#!/usr/bin/env node
// GitHub CLI 2.102.0 contract, backed only by a temporary bare repository.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { lockState, readState, writeState } from './ghstate.ts'

/** What ends a call: what it said and its exit status. */
class Ended extends Error {
  constructor(answer) {
    super('ended')
    this.answer = answer
  }
}

/** One call, in whatever process: `input` reads what stands on its standard input. */
export async function gh(args, env, input) {
  try {
    return await call(args, env, input)
  } catch (error) {
    if (error instanceof Ended) return error.answer
    throw error
  }
}

async function call(args, env, input) {
  const file = env.FAKE_GH_STATE
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  let out = ''
  const fail = (reason, status = 1) => {
    throw new Ended({ out, err: `${reason}\n`, status })
  }
  const done = () => {
    throw new Ended({ out, err: '', status: 0 })
  }
  // A call of the Host is made before the lock is taken: the Host may be asking this stand-in too.
  const statuses =
    args[1] === 'list' && args.includes('--head') && args[0] !== 'api' && env.FAKE_GH_HOST && flag('--repo') === 'test/project'
      ? await (async (socket) =>
          (await (await import('../../../api/src/index.ts')).everyWork((params) => socket.call(socket.socketPath(env.FAKE_GH_HOST), 'work.list', params))).map(
            (work) => [work.id, work.status],
          ))(await import('../../../api/src/socket.ts'))
      : undefined
  const field = (name) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1)
  const graphql = args[0] === 'api' && args[1] === 'graphql'
  const repository = graphql ? `${field('owner')}/${field('name')}` : flag('--repo')
  // The call that asks for the pull request of `unreadable` fails after `after` others were asked, so its failure is the last answer.
  const { unreadable } = readState(file)
  if (unreadable && repository === unreadable.repository && args.some((arg) => arg.includes(`pullRequest(number: ${unreadable.number})`))) {
    while (readState(file).calls.length < unreadable.after) await new Promise((done) => setTimeout(done, 10))
    await new Promise((done) => setTimeout(done, 500))
    fail('HTTP 502: 502 Bad Gateway')
  }
  // The state is locked from the read to the last write.
  const release = lockState(file)
  process.on('exit', release)
  try {
    const state = readState(file)
    if (args[0] === 'api' && args[1] === 'markdown') {
      if (state.mode === 'exit-before-read') fail('To get started with GitHub CLI, please run:  gh auth login', 4)
      const given = JSON.parse(input())
      state.calls.push({ args, input: given })
      writeState(file, state)
      if (state.mode === 'fail-render') fail('rendering failed')
      const users = state.users ?? []
      const teams = state.teams ?? []
      const lines = String(given.text).split('\n')
      let open
      const html = lines
        .map((line) => {
          const fence = /^\s*(`{3,}|~{3,})/.exec(line)
          if (open) {
            if (fence && fence[1][0] === open[0] && fence[1].length >= open.length && /^\s*(`+|~+)\s*$/.test(line)) open = undefined
            return ''
          }
          if (fence) {
            open = fence[1]
            return ''
          }
          return line
            .split(/(`+)([^`]|[^`].*?[^`])\1(?!`)/)
            .map((part, i) =>
              i % 3 === 0
                ? part
                    .replace(
                      /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull|discussions)\/\d+\S*|(?<![\w@/])[\w.-]+\/[\w.-]+#\d+/g,
                      (found) =>
                        `<a class="issue-link js-issue-link" href="${(found.startsWith('https:') ? found : found.replace('#', '/issues/').replace(/^/, 'https://github.com/')).replaceAll('&', '&amp;')}">${found}</a>`,
                    )
                    .replace(/(?<![\w@/])(?:@|&#64;)([A-Za-z0-9][\w-]*)/g, (found, name) =>
                      users.includes(name) ? `<a class="user-mention notranslate" href="https://github.com/${name}">@${name}</a>` : found,
                    )
                    .replace(/(?<![\w@/])@([\w-]+)\/([\w-]+)/g, (found, org, team) =>
                      teams.includes(`${org}/${team}`)
                        ? `<a class="team-mention js-team-mention notranslate" href="https://github.com/orgs/${org}/teams/${team}">${found}</a>`
                        : found,
                    )
                : '',
            )
            .join('')
        })
        .join('\n')
      out += `<p>${html}</p>\n`
      done()
    }
    // The repository itself, as the REST API gives it: public unless the state says otherwise.
    if (args[0] === 'api' && args[1] === 'repos/test/project' && args.length === 2) {
      state.calls.push({ args })
      writeState(file, state)
      if (state.visibility === 'unknown') fail('gh: Bad Gateway (HTTP 502)')
      out += JSON.stringify({ full_name: 'test/project', private: state.visibility === 'private', visibility: state.visibility ?? 'public' })
      done()
    }
    // The files of a pull request, page after page as `--paginate` asks for them, each as `--jq` writes it: the real one stops at 3000.
    const filesOf = args[0] === 'api' && /^repos\/test\/project\/pulls\/(\d+)\/files\?per_page=100$/.exec(args.at(-1))?.[1]
    if (filesOf) {
      if (!args.includes('--paginate') || flag('--jq') !== '.[].filename | @json') fail(`unsupported command ${args.join(' ')}`)
      out += state.prs
        .find((pr) => pr.number === Number(filesOf))
        .files.slice(0, 3000)
        .map(({ path }) => `${JSON.stringify(path)}\n`)
        .join('')
      done()
    }
    // An edit of a comment, as the REST API takes it: a comment that is gone is not found, and one of another login is refused.
    const edited = args[0] === 'api' && flag('--method') === 'PATCH' && /^repos\/test\/project\/issues\/comments\/(\d+)$/.exec(args[3])?.[1]
    if (edited) {
      const { body } = JSON.parse(input())
      state.calls.push({ args, input: { text: body } })
      // Someone deletes it right before the edit.
      if (state.mode === 'delete-before-edit') for (const pr of state.prs) pr.comments = pr.comments?.filter((comment) => !comment.url.endsWith(`-${edited}`))
      const comment = state.prs.flatMap((pr) => pr.comments ?? []).find(({ url }) => url.endsWith(`#issuecomment-${edited}`))
      if (comment && comment.viewerDidAuthor !== false) comment.body = body
      writeState(file, state)
      if (state.mode === 'unreachable') fail('could not reach github.com')
      if (!comment) fail('gh: Not Found (HTTP 404)')
      if (comment.viewerDidAuthor === false) fail('gh: Must have admin rights to Repository. (HTTP 403)')
      if (state.mode === 'lost-comment') fail('the answer was lost')
      out += JSON.stringify(comment)
      done()
    }
    if (!['test/project', ...(state.repositories ?? [])].includes(repository)) fail('an explicit --repo test/project is required')
    const head = (branch) => spawnSync('git', ['--git-dir', state.remote, 'rev-parse', '--verify', `refs/heads/${branch}`], { encoding: 'utf8', env })
    const select = (value) =>
      Object.fromEntries(
        flag('--json')
          .split(',')
          .filter((key) => key !== state.withheld)
          .map((key) => [key, value[key]]),
      )
    // What `view` and `list` give of a pull request.
    const shown = (pr) => {
      // Asked of git only when wanted: a list can hold many.
      const current = flag('--json').includes('headRefOid') && !pr.isCrossRepository ? head(pr.headRefName) : undefined
      const changed =
        flag('--json').includes('files') && pr.files === undefined
          ? spawnSync('git', ['--git-dir', state.remote, 'diff', '--name-only', `${pr.baseRefName}...${pr.headRefName}`], { encoding: 'utf8', env })
              .stdout.split('\n')
              .filter(Boolean)
              .map((path) => ({ path }))
          : pr.files
      // As the real one: at most 100 files of each, and how many there are.
      return select({
        statusCheckRollup: [],
        isCrossRepository: false,
        ...pr,
        ...(pr.comments ? { comments: pr.comments.map((comment) => ({ viewerDidAuthor: true, ...comment })) } : {}),
        files: changed?.slice(0, 100),
        changedFiles: changed?.length,
        headRefOid: state.staleHead ?? pr.staleHead ?? (current?.status === 0 ? current.stdout.trim() : pr.headRefOid),
        closed: pr.state !== 'OPEN',
        mergedAt: pr.state === 'MERGED' ? (pr.mergedAt ?? '2026-12-20T00:00:00Z') : null,
      })
    }
    const command = args[1]
    // The git host takes a body of at most 65536 characters.
    const bodyOf = () => {
      const body = readFileSync(flag('--body-file'), 'utf8')
      if (body.length > 65_536) fail('GraphQL: Body is too long (maximum is 65536 characters)')
      return body
    }
    const entry = { args }
    if (statuses) entry.statuses = statuses
    state.calls.push(entry)
    const save = () => writeState(file, state)
    save()
    if (state.mode === 'signed-out') fail('To get started with GitHub CLI, please run:  gh auth login', 4)
    if (state.mode === 'unreachable') fail('could not reach github.com')
    if (state.mode === 'hang') await new Promise((done) => setTimeout(done, 300_000))
    if (graphql) {
      // As the real one: what was found is printed, and a number that names no pull request is null, an error and exit 1.
      const asked = [...field('query').matchAll(/(\w+): pullRequest\(number: (\d+)\)/g)].map(([, alias, number]) => [
        alias,
        Number(number),
        state.prs.find((pr) => (pr.repository ?? 'test/project') === repository && pr.number === Number(number)),
      ])
      const missing = asked.filter(([, , pr]) => !pr).map(([, number]) => `Could not resolve to a PullRequest with the number of ${number}.`)
      out += JSON.stringify({
        data: {
          repository: Object.fromEntries(
            asked.map(([alias, , pr]) => [alias, pr ? { state: pr.state, mergedAt: pr.mergedAt ?? null, mergeCommit: pr.mergeCommit ?? null } : null]),
          ),
        },
        ...(missing.length ? { errors: missing.map((message) => ({ type: 'NOT_FOUND', message })) } : {}),
      })
      if (missing.length) fail(`gh: ${missing.join('\n')}`)
    } else if (command === 'list') {
      // Newest first, and 30 unless a limit is given.
      const wanted = flag('--state') ?? 'open'
      const found = state.prs.filter(
        (pr) =>
          (pr.repository ?? 'test/project') === repository &&
          (flag('--head') === undefined || pr.headRefName === flag('--head')) &&
          (flag('--base') === undefined || pr.baseRefName === flag('--base')) &&
          (wanted === 'all' || pr.state.toLowerCase() === wanted),
      )
      out += JSON.stringify(
        found
          .sort((a, b) => b.number - a.number)
          .slice(0, Number(flag('--limit') ?? 30))
          .map(shown),
      )
    } else if (command === 'create') {
      if (state.mode === 'crash-create') {
        process.kill(process.ppid, 'SIGKILL')
        process.exit(1)
      }
      if (state.mode === 'fail-create') fail('opening failed')
      const branch = flag('--head'),
        base = flag('--base')
      const existing = state.prs.find((pr) => !pr.isCrossRepository && pr.headRefName === branch && pr.baseRefName === base && pr.state === 'OPEN')
      if (existing) fail(`a pull request for branch "${branch}" into branch "${base}" already exists:\n${existing.url}`)
      const commit = head(branch)
      if (commit.status !== 0 || head(base).status !== 0 || commit.stdout === head(base).stdout)
        fail(
          `pull request create failed: GraphQL: Head sha can't be blank, Base sha can't be blank, No commits between ${base} and ${branch}, Head ref must be a branch (createPullRequest)`,
        )
      const number = state.prs.length + 1
      const pr = {
        number,
        url: `https://github.com/test/project/pull/${number}`,
        title: flag('--title'),
        body: bodyOf(),
        state: 'OPEN',
        isDraft: args.includes('--draft'),
        baseRefName: base,
        headRefName: branch,
        headRefOid: commit.stdout.trim(),
        comments: [],
      }
      state.prs.push(pr)
      // Someone closes it at once.
      if (state.closeNew) pr.state = 'CLOSED'
      save()
      if (state.mode === 'lost-create') fail('the answer was lost')
      out += `${pr.url}\n`
    } else if (command === 'view') {
      const pr = state.prs.find((pr) => pr.number === Number(args[2]))
      if (!pr) fail('no pull request found')
      out += JSON.stringify(shown(pr))
    } else if (command === 'comment') {
      const pr = state.prs.find((pr) => pr.number === Number(args[2]))
      if (!pr) fail('no pull request found')
      // Each comment of the git host has a number of its own, also after one was deleted.
      state.comments = (state.comments ?? 0) + 1
      pr.comments.push({ body: bodyOf(), url: `${pr.url}#issuecomment-${state.comments}` })
      save()
      if (state.mode === 'lost-comment') fail('the answer was lost')
      out += `${pr.comments.at(-1).url}\n`
    } else fail(`unsupported command ${args.join(' ')}`)
    done()
  } finally {
    process.off('exit', release)
    release()
  }
}

if (import.meta.main) {
  const { out, err, status } = await gh(process.argv.slice(2), process.env, () => readFileSync(0, 'utf8'))
  process.stdout.write(out)
  process.stderr.write(err)
  process.exitCode = status
}
