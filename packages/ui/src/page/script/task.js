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

// A change in a line: its name, which is that of its Work where that differs from `said`, the title of the task, and else its kind; its pull request, which
// can be one of `prs`, how it stands where that does not say so, and its state (`status`).
const changeOf = (chain, said, prs) => {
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
    is: named && x.kind,
    status,
    stands: !over && (kind || (status !== 'succeeded' && (own(ENDED, status) || status || '').toLowerCase())),
    last: lastOf(chain),
  }
}

// The changes that the task does not show, each in a line that leads to it; one that failed since what runs began says why. Above them what all took.
const changesHtml = (X, t, all, prs) => {
  const since = runsSince(X, t.works),
    [took, cost] = sumOf(all.slice(0, X.want).flatMap((chain) => chain.map((c) => c.w || {}))),
    sums = [took, cost && cost + ' at API prices'].filter(Boolean).join(', '),
    line = (chain) => {
      const { id } = chain[0],
        { name, kind, pull, is, stands, last } = changeOf(chain, t.title, prs),
        says = [pull ? [`PR ${pull.number}`, pull.state].filter(Boolean).join(' ') : is, stands].filter(Boolean).join(', ')
      return `<a class="it" id="work-${e(id)}" href="${e(`${taskTo(t)}&change=${id}`)}"${tip(name)}><span><span data-fit="" class="t">${e(name)}</span></span>${mark([kind, says])}<span class="f">${last ? dm(last) : ''}</span></a>${failedSince(chain, prs, since) ? bad(whyFailed(chain.at(-1))) : ''}`
    }
  return `<div class="changes">${dim(sums && `${all.length > X.want ? `The last ${X.want}` : `All ${all.length}`} changes: ${sums}`)}${all
    .slice(1, X.want)
    .map(line)
    .join('')}</div>`
}

// What is said of the reading of the Works: that they are read or why they were not, and below the `list` of the changes the button for more.
const rest = (X, total, list) =>
  (X.busy ? '<p class="d gap" role="status">Reading the Works…</p>' : '') +
  bad(X.failed && `The Works could not be read: ${X.failed}.`) +
  (!X.busy && (X.failed || (list && total > X.want))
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

// What the address names within a task: one of its changes, by the ID of a Work of it, and the report or the list of the changes.
const inTask = (hash = location.hash) => {
  const q = new URLSearchParams(/\?task=[^&]*&(.*)$/.exec(hash)?.[1] ?? '')
  return { at: q.get('change') ?? '', part: q.has('report') ? 'report' : q.has('changes') ? 'changes' : '' }
}

// A pull request of a task with its state; and those that are over, where it has more than five: these stand on the page of the changes.
const pullSays = (t, p) =>
    out0(p.url, `PR ${e(p.number)}`) + (!t.prs ? '' : ' ' + (p.state ? e(p.state) : 'state not known: ' + e(p.unknown))),
  // Whether this is the pull request that a change names.
  isPullOf = (its, p) => !!its?.told && p.number === its.number && (!its.url || !p.url || p.url.toLowerCase() === its.url.toLowerCase()),
  overOf = (t) => (t.prs?.length > 5 ? t.prs.filter((p) => ['merged', 'closed'].includes(p.state)) : [])

// A task that is opened, or of it one `other` change, the report of a change or the list of the other ones: the title, the HTML, and for what is within
// a task the way back.
const taskHtml = (X) => {
  const t = taskAt(X.project, X.id)
  if (!t) return ['Task', '<p class="d">The task list is not known, so this task cannot be shown.</p>']
  const prs = t.prs || t.pulls,
    all = t.works ? chains(X, t.works, prs) : [],
    nth = all.findIndex((chain) => chain.some((c) => c.id === X.at)),
    chain = all[Math.max(0, nth)],
    shown = chain && changeOf(chain, t.title, prs),
    other = nth > 0 && shown,
    here = taskTo(t) + (other ? '&change=' + chain[0].id : ''),
    over = overOf(t),
    // Those that no change names stand below the changes.
    alone = over.length ? prs.filter((p) => !all.some((chain) => isPullOf(pullOf(chain, prs), p))) : [],
    way = (to, name) => ({ to, title: short(wholeName(name), 60) })
  // One that is older than those that are read is read too.
  while (nth >= X.want) X.want += 10
  if (X.part === 'changes' && (all.length > 1 || over.length))
    return [
      'Earlier changes',
      (all.length > 1 ? changesHtml(X, t, all, prs) + rest(X, all.length, true) : '') +
        about('Other pull requests', alone.length && `<ul class="sum">${alone.map((p) => `<li>${pullSays(t, p)}</li>`).join('')}</ul>`),
      way(taskTo(t), t.title),
    ]
  if (X.part === 'report' && chain) {
    const { name, is } = shown
    return ['Full report', dim(is && `${is}: ${name}`) + changeReport(X, chain) + rest(X), way(here, other ? name : t.title)]
  }
  return [
    `<span class="d who">${whose(t.project)}</span>${e(other ? other.name : wholeName(t.title))}`,
    glanceHtml(X, t, all, chain, shown, other),
    ...(other ? [{ to: taskTo(t) + '&changes', title: 'Earlier changes' }] : []),
  ]
}

// A task at a glance with the change that is `shown`, or an `other` change of it: two lines of facts, its steps, then as a whole what failed and
// what waits for the operator, the beginning of each text, what is not shown of what was asked for, and the rows that lead to the rest.
const glanceHtml = (X, t, all, chain, shown, other) => {
  const prs = t.prs || t.pulls,
    // The report is that of this change, also when another one begins meanwhile.
    report = chain && `${taskTo(t)}&change=${chain[0].id}&report`,
    its = chain && pullOf(chain, prs),
    isIts = (p) => isPullOf(its, p),
    over = other ? [] : overOf(t).filter((p) => !isIts(p)),
    // The pull request of this change stands first.
    pulls = [
      its && !its.told && out0(its.url, `PR ${e(its.number)}`),
      ...prs.filter(isIts).map((p) => pullSays(t, p)),
      ...(other ? [] : prs.filter((p) => !isIts(p) && !over.includes(p)).map((p) => pullSays(t, p))),
      over.length && `<a href="${e(taskTo(t) + '&changes')}">${over.length} merged or closed</a>`,
    ].filter(Boolean),
    // Another change has what is asked on its own pull request.
    asks = D.asked.filter((a) => asksOn(a, t) && (!other || stillOpen(t).some((p) => isIts(p) && asksFor(a, p)))),
    // A question that stands there as a whole is not said in the reason too.
    because = asks.some((a) => askedOn(a.item, t)) ? t.because.replace(/(?:^|; )the operator is asked: [^]*$/, '') : t.because,
    { says, last } = standing({ ...t, because }),
    state = landed(t) ? 'Merged' : own(Object.fromEntries(COL), t.column),
    done = t.column === 'done',
    // The day that stands above the last of the steps that are shown.
    on = (chain || [])
      .flatMap(({ w }) => (w?.steps || []).map(beganAt))
      .filter(Boolean)
      .map(dm)
      .at(-1),
    stood = (waitsFor(t) ? `Waits for you, ${state.toLowerCase()}` : state) + (done ? doneOn(t, on) : ''),
    goal = goalIn(t),
    div = (L) => L.map((x) => (x ? `<div>${x}</div>` : '')).join(''),
    facts = div([
      other
        ? `<span class="st ${own({ running: 'runs', failed: 'failed' }, other.status) || ''}">${e(own(ENDED, other.status) || cap1(other.status))}</span>`
        : SIGNS.includes(t.column) && !landed(t)
          ? `<span class="bad">${stood}</span>`
          : stood,
      pulls.join(', ') + (last && !other && !done && dayOf(last) !== on ? (prs.length === 1 ? ' ' : ', the last ') + dayOf(last) : ''),
      /^(before|after)-/.test(t.when) && !done && 'Due ' + e(cap(t.when).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())),
    ]),
    runs = chain?.some((c) => c.info.status === 'running'),
    since = runs && ranSince(chain),
    works = (chain || []).map((c) => c.w || {}),
    [took, cost] = sumOf(works),
    // Of one that runs how long it has run stands in the place of the time of its steps.
    used =
      div([...spentBy(works), runs ? (since ? 'Running for ' + ago(since) : 'Running') : took, cost].map((x) => x && e(x))) +
      (all.length > 1 && !other && shown.is ? `<div class="goal"${tip(shown.name)}>Change: ${e(shown.name)}</div>` : ''),
    parts = chain && partsOfChange(X, chain),
    failed = other ? [] : all.slice(1, X.want).filter((one) => failedSince(one, prs, runsSince(X, t.works))),
    told =
      (parts?.whys ?? '') +
      failed.map((one) => `<p class="bad"><b>${e(changeOf(one, t.title, prs).name)}:</b> ${e(whyFailed(one.at(-1)))}</p>`).join('') +
      asks.map((a) => `<p>You are asked: <a href="${e(homeTo({ id: askId(a) }))}">${e(headOf(flat(a.question)))}</a></p>`).join('') +
      (says && !other ? `<p class="d stands">${says}</p>` : '') +
      (chain ? rest(X) : ''),
    empty = !t.works
      ? 'The Works are not known: the Host gave no whole list of this Project.'
      : /the Host holds no Work w-/.test(t.because)
        ? 'The Host no longer holds the Works this task names.'
        : 'No steps recorded.'
  return `<div class="d facts">${facts}${goal && `<div class="goal">${goal}</div>`}</div>${used && `<div class="d facts used">${used}</div>`}<div class="behind glance">${
    parts ? about('How it went', stepsHtml(parts.lines, report)) : dim(empty)
  }${told && `<div class="told">${told}</div>`}${
    parts
      ? about(parts.changed, glance(heard0(parts.said))) +
        about('Why', glance(parts.goal)) +
        parts.asked +
        `<div class="ways">${linkRow('to-report', report, '', 'Full report', ['', ''])}${
          all.length > 1 && !other ? linkRow('to-changes', taskTo(t) + '&changes', '', 'Earlier changes', ['', all.length - 1]) : ''
        }</div>`
      : ''
  }</div>`
}

// What is read of the Works of the task that is open, the changes 10 at a time.
const stand = (project, id) => {
  if (P?.project !== project || P.id !== id) P = { project, id, want: 10, full: new Map(), busy: false, failed: '' }
  return Object.assign(P, inTask())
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
