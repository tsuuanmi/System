// When the Work of these that runs began, the first of several.
const runsSince = (X, L) =>
  L.filter((info) => info.status === 'running')
    .map((info) => info.at || X.full.get(info.id)?.admittedAt || D.running.find((r) => r.id === info.id)?.since)
    .filter(Boolean)
    .sort()[0]
// Since when a change has run: since its first step began, or where that was not read since the Work of it was admitted.
const ranSince = (chain) => {
  const admitted = ({ id, info, x }) => info.at || x.admittedAt || D.running.find((r) => r.id === id)?.since
  for (const c of chain) {
    const steps = (c.w?.steps || []).filter((s) => s.attempts.length)
    if (c.w?.steps && !steps.length) continue
    return (steps.length && beganAt(steps[0])) || admitted(c)
  }
  return admitted(chain[0])
}
// Whether a change failed after that time: a failure that the one that runs does not show.
const failedSince = (chain, prs, since) =>
  !!since &&
  chain.at(-1).x.status === 'failed' &&
  !chain.some((c) => c.info.status === 'running') &&
  !['merged', 'closed'].includes(pullOf(chain, prs)?.state) &&
  lastOf(chain) > since

// These Works, the newest first, as changes: each with its reviews and repairs, from the first to the last. What still runs comes first, or
// where nothing does the change of the newest Work, then what failed since that began, then what has an open one of the pull requests `prs`.
const chains = (X, L, prs = []) => {
  const all = new Map(L.map((info) => [info.id, { id: info.id, info, w: X.full.get(info.id), x: known(info, X.full.get(info.id)) }])),
    root = (one, seen = new Set()) => {
      const of = all.get(one.info.reviews || one.info.repairs || one.w?.reviews || one.w?.repairs)
      return !of || seen.has(of) ? one : root(of, seen.add(of))
    },
    found = new Map()
  for (const one of [...all.values()].reverse()) {
    const of = root(one)
    if (!found.has(of)) found.set(of, [])
    if (one === of) found.get(of).unshift(one)
    else found.get(of).push(one)
  }
  const runs = L.some((info) => info.status === 'running'),
    since = runsSince(X, L),
    last = (chain) =>
      chain.some((c) => (runs ? c.info.status === 'running' : c.id === L[0].id))
        ? 0
        : failedSince(chain, prs, since)
          ? 1
          : pullOf(chain, prs)?.state === 'open'
            ? 2
            : 3
  return [...found.values()].reverse().sort((a, b) => last(a) - last(b))
}

// The pull request of a change, as the list or its Works name it, with its state where it is one of `prs`. Of two with its number, in two
// repositories, it is the one with its address. Where the list has no address of it, it is that which a Work of the change published.
const pullOf = (chain, prs) => {
  const c = chain.findLast((c) => c.info.pull || c.w?.pr)
  if (!c) return
  const number = c.info.pull?.number ?? c.w.pr,
    url = c.info.pull?.url ?? chain.findLast(({ w }) => w?.published?.number === number)?.w.published.url,
    same = prs.filter((p) => p.number === number),
    its = same.length > 1 ? same.find((p) => url && p.url?.toLowerCase() === url.toLowerCase()) : same[0]
  return { number, told: !!its, state: its?.state, url: its?.url ?? url }
}

// When the last step of a change ended, else when its last Work began.
const lastOf = (chain) =>
  chain
    .flatMap(({ info, w }) => [info.at || w?.admittedAt, ...(w?.steps ?? []).flatMap((s) => s.attempts.map((a) => a.endedAt))])
    .filter(Boolean)
    .sort()
    .at(-1)

// Why the last Work of a change failed, as far as it was read.
const whyFailed = ({ w, x }) =>
  !w?.steps ? 'Why it failed was not read.' : endedBy(x) || cap1(because(brokeAt(w)?.reason || '')) || 'It does not say why it failed.'

// One change stands open: the first, or the one that was pressed. Where there are more it has its name and its state above it, and each
// other one is a line below it, which shows that one in its place; one that failed since what runs began says why. `said` is the title above them and `prs`
// are the pull requests there.
const workRows = (X, all, said, prs = []) => {
  const at = all.find((chain) => chain.some((c) => c.id === X.at)) ?? all[0]
  if (all.length === 1) return chainHtml(X, at, prs)
  const of = (chain) => {
      const { x } = chain[0],
        pull = pullOf(chain, prs),
        { status } = (chain.find((c) => c.x.status === 'running') ?? chain.at(-1)).x,
        over = ['merged', 'closed'].includes(pull?.state),
        kind = (!over && own({ running: 'runs', failed: 'failed' }, status)) || '',
        named = x.title && wholeName(x.title) !== wholeName(said)
      return {
        name: named ? wholeName(bare(x.title)) : x.kind,
        kind,
        pull,
        says: [
          pull ? [`PR ${pull.number}`, pull.state].filter(Boolean).join(' ') : named && x.kind,
          !over && (kind || (status !== 'succeeded' && (own(ENDED, status) || status || '').toLowerCase())),
        ]
          .filter(Boolean)
          .join(', '),
        last: lastOf(chain),
      }
    },
    { name, kind, pull, says } = of(at),
    since = runsSince(
      X,
      all.flatMap((chain) => chain.map((c) => c.info)),
    ),
    number = pull && `PR ${pull.number}`,
    facts = [says && mark([kind, says]).replace(number, () => out0(pull.url, number))].filter(Boolean),
    others = all
      .filter((chain) => chain !== at)
      .map((chain) => {
        const { id } = chain[0],
          one = of(chain)
        return `<button class="it" id="work-${e(id)}" data-shows="${e(id)}"${tip(one.name)}><span><span data-fit="" class="t">${e(one.name)}</span></span>${mark([one.kind, one.says])}<span class="f">${one.last ? dm(one.last) : ''}</span></button>${failedSince(chain, prs, since) ? bad(whyFailed(chain.at(-1))) : ''}`
      })
      .join('')
  return `<h3 class="change" id="shown-change" tabindex="-1">${e(name)}</h3><div class="d facts">${facts.map((x) => `<div>${x}</div>`).join('')}</div>${chainHtml(X, at)}${others && `<div class="changes"><h3 class="hh">Other changes</h3>${others}</div>`}`
}

// What stands beside a list of changes: that they are read, why they were not, and the button for more.
const rest = (X, total) =>
  (X.busy ? '<p class="d gap" role="status">Reading the Works…</p>' : '') +
  bad(X.failed && `The Works could not be read: ${X.failed}.`) +
  (!X.busy && (X.failed || total > X.want)
    ? `<p class="gap"><button data-older="1">${X.failed ? 'Read again' : `Show older (${total - X.want} more)`}</button></p>`
    : '')

// What the facts of a task say too: that Works of it run, or that pull requests of it are open or merged, the last on a day.
const RAN = RegExp('^' + IDS + ' runs?$'),
  STANDS = /^(\S+(?:, \S+)*)(?: and \d+ more)? (?:is|are) (open|merged|closed)(?:, the last on ([\d-]+))?$/,
  repeats = (t, part) => {
    const ran = RAN.exec(part)?.[1].split(', '),
      [, refs, state] = STANDS.exec(part) || [],
      its = (ref) => t.pulls.find((p) => p.ref === ref)?.url
    return ran
      ? ran.every((id) => t.works?.some((w) => w.id === id))
      : !!refs && refs.split(', ').every((ref) => its(ref) && t.prs?.some((p) => p.url === its(ref) && p.state === state))
  }

// Why a task stands there, in sentences: what no fact says, and all of a wait; and the last merge. A name as `owner/name#41` stays as it is.
const standing = (t) => {
  const parts = t.because.split('; '),
    wait = ['waiting', 'later', 'unknown'].includes(t.column) ? 0 : parts.findIndex((s) => s.startsWith('the list says it waits for: ')),
    gone = parts.map(
      (s, i) =>
        (wait < 0 || i < wait || (!wait && ['merged', 'closed'].includes(STANDS.exec(s)?.[2]))) &&
        (repeats(t, s) || (!!t.doneAt && /^done on [\d-]+, says the list$/.test(s))),
    ),
    says = plain(t)
      .split('; ')
      .filter((s, i) => s && !gone[i])
  if (t.column === 'unknown') says[0] = 'could not be checked: ' + (says[0] ?? '')
  return {
    last: parts.map((s, i) => gone[i] && STANDS.exec(s)?.[3]).find(Boolean),
    says: why(t, says.map((s) => s.replace(/^\p{Ll}+(?=[\s,.:…]|$)/u, (word) => cap1(word)) + (/[.!?…]$/.test(s) ? '' : '.')).join(' ')),
  }
}

// When a task was done: a list that was written by hand has the day alone. The day `on` stands above the last steps and is not said again.
const doneOn = (t, on) => {
  if (!t.doneAt) return ''
  const day = dayOf(t.doneAt) === on ? '' : dayOf(t.doneAt)
  return [' ', t.doneAt.length > 10 && hm(t.doneAt), day].filter(Boolean).join(' ').replace(/^ +/, ' ').trimEnd()
}

// The goal of a task, which leads to it where the page has it. Without the whole list, or the file of the goal, it is not known.
const goalIn = (t) => {
  const d = t.goal && places().every.find((x) => x.key === t.goal)
  if (d) return `Goal: ${mine(d) ? `<a href="${e(d.to)}">${e(bare(d.title))}</a>` : e(bare(d.title))}`
  return D.learning && !t.unlisted && (t.goal || !t.works) ? 'Goal not known' : ''
}

// A task that is opened: its Project and whole name, and apart from these why it stands there, its facts, and its Works in order.
const taskHtml = (X) => {
  const t = taskAt(X.project, X.id)
  if (!t) return ['Task', '<p class="d">The task list is not known, so this task cannot be shown.</p>']
  const prs = (t.prs || t.pulls).map(
    (p) => out0(p.url, `PR ${e(p.number)}`) + (!t.prs ? '' : ' ' + (p.state ? e(p.state) : 'state not known: ' + e(p.unknown))),
  )
  // Of more than five, those that are over are one fold.
  const over = prs.length > 5 ? prs.filter((_, i) => ['merged', 'closed'].includes(t.prs?.[i].state)) : [],
    still = prs.filter((x) => !over.includes(x)),
    shut = over.map((x) => `<li>${x}</li>`).join('')
  const all = t.works && chains(X, t.works, t.prs || t.pulls),
    total = all?.length,
    works = !all
      ? '<p class="d">The Works are not known: the Host gave no whole list of this Project.</p>'
      : !total
        ? `<p class="d">${/the Host holds no Work w-/.test(t.because) ? 'The Host no longer holds the Works this task names.' : 'No steps recorded.'}</p>`
        : `<div>${workRows(X, all.slice(0, X.want), t.title, t.prs || t.pulls)}</div>${rest(X, total)}`,
    state = landed(t) ? 'Merged' : own(Object.fromEntries(COL), t.column),
    { says, last } = standing(t),
    done = t.column === 'done',
    chain = all?.find((chain) => chain.some((c) => c.id === X.at)) ?? all?.[0],
    // The day that stands above the last of the steps that are shown.
    on = (chain || [])
      .flatMap(({ w }) => (w?.steps || []).map(beganAt))
      .filter(Boolean)
      .map(dm)
      .at(-1),
    stood = (waitsFor(t) ? `Waits for you, ${state.toLowerCase()}` : state) + (done ? doneOn(t, on) : ''),
    // The change that runs, also while another one was pressed.
    runs = [chain, ...(all || [])].find((chain) => chain?.some((c) => c.info.status === 'running')),
    since = runs && ranSince(runs),
    [took, cost] = sumOf((all || []).slice(0, X.want).flatMap((chain) => chain.map((c) => c.w || {}))),
    // Of one that runs how long it has run stands in the place of the time of its steps.
    sums = [!runs && took, cost && cost + ' at API prices'].filter(Boolean).join(', '),
    facts = [
      SIGNS.includes(t.column) && !landed(t) ? `<span class="bad">${stood}</span>` : stood,
      goalIn(t),
      still.join(', ') + (last && !done && dayOf(last) !== on ? (prs.length === 1 ? ' ' : ', the last ') + dayOf(last) : ''),
      shut && fold(`prs ${t.project} ${t.id}`, over.length + ' merged or closed', `<ul class="prs">${shut}</ul>`),
      /^(before|after)-/.test(t.when) && !done && 'Due ' + e(cap(t.when).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())),
      runs && (since ? 'Running for ' + ago(since) : 'Running'),
      sums && (total > X.want ? `Last ${X.want} changes: ` : '') + sums,
    ].filter(Boolean)
  return [
    `<span class="d who">${whose(t.project)}</span>${e(wholeName(t.title))}`,
    `<div class="d facts">${facts.map((x) => `<div>${x}</div>`).join('')}</div>${says && `<p class="d stands">${says}</p>`}${works}`,
  ]
}

// What is read of the Works of the task that is open, the changes 10 at a time.
const stand = (project, id) => {
  if (P?.project !== project || P.id !== id) P = { project, id, want: 10, full: new Map(), busy: false, failed: '' }
  return P
}
const repaint = (X) => {
  if (X === P && view0() === 'goals') draw()
}

// The Works of the changes that are shown are read, those not read yet or all of them `again`, in as few asks as the dashboard takes.
const readWorks = async (mine, again) => {
  mine.begun = true
  const of = taskAt(mine.project, mine.id),
    ids = chains(mine, of?.works || [], of?.prs || of?.pulls)
      .slice(0, mine.want)
      .flatMap((chain) => chain.map((c) => c.id))
      .filter((id) => again || !mine.full.has(id))
  if (mine.busy || !ids.length) return
  mine.busy = true
  mine.failed = ''
  mine.again = again
  repaint(mine)
  const path = `item.json?project=${encodeURIComponent(mine.project)}&item=${encodeURIComponent(mine.id)}`
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const got = await within(LONG, async (signal) => {
        const a = await fetch(`${path}&works=${ids.slice(i, i + 50)}`, { cache: 'no-store', signal })
        if (!a.ok) throw Error(a.status === 404 ? 'the dashboard no longer lists this task' : 'the dashboard answered ' + a.status)
        return a.json()
      })
      if (got.failed) throw Error(got.failed)
      for (const w of got.works) mine.full.set(w.id, w)
    }
  } catch (x) {
    mine.failed = x instanceof TypeError ? 'the dashboard did not answer' : x.message
  }
  mine.busy = false
  repaint(mine)
}
