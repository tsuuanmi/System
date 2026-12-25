/** Stands in for `gh api`: the reads the command makes, from a state file and a bare repository. It refuses a write, as a test of a reader must. */
import { appendFileSync, readFileSync } from 'node:fs'
import { tipOf } from '../../../reports/tests/support/remote.ts'

const state = JSON.parse(readFileSync(process.env.GH_STATE!, 'utf8'))
const args = process.argv.slice(2)
if (args[0] !== 'api' || args[1] !== '--method') throw new Error(`unexpected gh ${args.join(' ')}`)
const [method, address] = [args[2]!, args[3]!]
const body = args.includes('--input') ? JSON.parse(readFileSync(0, 'utf8')) : undefined
appendFileSync(`${process.env.GH_STATE}.calls`, `${method} ${address}\n`)

const answer = (value: unknown): never => { process.stdout.write(JSON.stringify(value)); process.exit(0) }
const fail = (why: string): never => { process.stderr.write(why); process.exit(1) }
const missing = (): never => fail('gh: \u001b[31mNot Found (HTTP 404)\n')
const allowed = args.includes('--allow-escape-sequences')
if (allowed && !state.allows) fail('unknown flag: --allow-escape-sequences\n')
/** One page of 100, as GitHub cuts a list. */
const page = <T>(all: T[], query: string): T[] => {
  const at = Number(new URLSearchParams(query).get('page') ?? 1)
  return all.slice((at - 1) * 100, at * 100)
}

if (method === 'POST' && address === 'graphql') {
  if (!/^\s*query\b/.test(body.query)) throw new Error('not a query')
  const from = Number(body.variables.after ?? 0)
  const nodes = state.threads.slice(from, from + 100)
  answer({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: from + 100 < state.threads.length, endCursor: String(from + 100) }, nodes } } } } })
}
if (method !== 'GET') fail(`gh: the stand-in writes nothing: ${method} ${address}\n`)
const [path, query = ''] = address.split('?')
const under = `repos/${state.repository}/`
if (!path!.startsWith(under)) missing()
const rest = path!.slice(under.length)
if (rest === `pulls/${state.pull.number}`) answer(state.pull)
if (rest === 'git/ref/heads/dev') answer({ object: { sha: state.dev ?? tipOf(state.remote, 'dev') } })
if (rest === `commits/${state.pull.head.sha}/check-runs`) answer({ total_count: state.checks.length, check_runs: page(state.checks, query) })
// The log of a job is plain text, and the ID of a job is that of its check run.
const job = /^actions\/jobs\/(\d+)\/logs$/.exec(rest)?.[1]
if (job && job in state.logs) {
  if (state.logs[job].includes('\u001b') && !allowed) fail('the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway\n')
  process.stdout.write(state.logs[job])
  process.exit(0)
}
if (rest === `commits/${state.pull.head.sha}/status`) answer({ total_count: state.statuses.length, statuses: page(state.statuses, query) })
missing()
