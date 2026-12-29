// A row of a Work that opens it. In the dialog of an Account a running one is words alone.
const opening = (id, h) => `<button class="open" data-work="${e(id)}">${h}</button>`
const work = (r, opens, name = brief) => {
  const h = `${dot(r.project)}<span${tip(r.title || r.id)}>${e(name(r.title || r.id))}</span><br><span class="d">${e(r.waiting ? `Waiting for ${because(r.waiting)}` : r.atCheck ? 'At the Check' : r.step ? stepName(r.step) : 'Step not known')}, the Work began ${ago(r.since)} ago${r.project ? '' : ', no project'}</span>`
  return `<div class="li"><div>${opens ? opening(r.id, h) : h}</div><div>${tags(r.workers, r.waiting || r.atCheck ? '' : /^check(-\d+)?$/.test(r.step) ? '<span class="tag">Host</span>' : '')}</div></div>`
}

// What `status` left out may be of any Project and on any Account, so then none is not said.
const left = () => (D.runningLeft ? `<p class="d gap">${n(D.runningLeft, 'running Work')} not shown.</p>` : '')

// The running Works, newest first: a fold that says what it leaves out.
const running = (p) => {
  const L = D.running.filter((r) => !p || r.project === p).sort((a, b) => b.since.localeCompare(a.since)),
    name = naming(L.map((r) => r.title || r.id))
  return L.length ? fold('running', cap1(running0(L.length)), box(L.map((r) => work(r, true, name)).join('')) + left()) : left()
}

// The published changes that no task shown here names: the last group of Tasks, which says what it leaves out. While words are
// typed it has only those with them. With only the words of `status` a task tells its pull requests by their numbers; `unsure` is
// where a task may have more than it tells; of those under Later, only one that waits, whose words are by hand.
const changed = (p, typed) => {
  const held = new Set(D.tasks.flatMap((t) => [...(t.works || []).map((w) => w.id), ...[...(t.prs || []), ...t.pulls].map((x) => x.url)])),
    urls = new Set(),
    at = (w) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(w.url) || [],
    worded = (w) => D.tasks.filter((t) => (!w.project || t.project === w.project) && !t.works),
    its = (w) =>
      worded(w).some(
        (t) => t.because.includes(w.id) || t.pulls.some((x) => x.ref === '#' + at(w)[2] || x.ref === at(w)[1] + '#' + at(w)[2]),
      ),
    unsure = (w) =>
      !(w.project
        ? D.tasksWhole.includes(w.project)
        : !D.listsLeft && !D.listsUnknown && !Object.keys({ ...D.tasksLeft, ...D.tasksUnknown }).length) ||
      worded(w).some(
        (t) => t.column !== 'todo' && (t.column !== 'later' || t.byHand) && (!t.pulls.length || /\d more\b|…/.test(t.because)),
      ),
    L = D.ended.done.filter(
      (w) =>
        w.workflow === 'development' &&
        link(w.url) &&
        (!p || w.project === p) &&
        has(w, typed) &&
        !held.has(w.id) &&
        !held.has(w.url) &&
        !its(w) &&
        !urls.has(w.url) &&
        urls.add(w.url),
    ),
    some = L.some(unsure),
    name = naming(L.map((w) => w.title || w.id)),
    notes = [
      some && 'Some may belong to a task: not every task tells its Works here.',
      D.ended.cutAt && 'More Works ended than the Host lists.',
      D.ended.scheduled &&
        `A change that a Work of a Schedule published is not listed: ${n(D.ended.scheduled, 'Work')} of Schedules that succeeded since ${till(D.ended.since)} may have published one.`,
    ]
      .filter(Boolean)
      .map((x) => `<p class="d gap">${x}</p>`)
      .join('')
  return L.length || (notes && !typed.length)
    ? group(
        { k: 'changes', name: 'Other published changes', open: false },
        L.length,
        L.map(
          (w) =>
            `<div class="li"><div>${opening(w.id, `${dot(w.project)}<span${tip(w.title || w.id)}>${e(name(w.title || w.id))}</span><br><span class="d">Published${w.project ? '' : ', no project'}, ended ${till(w.at)}</span>`)}</div>${pr({ url: w.url, number: at(w)[2] ?? '' })}</div>`,
        ),
        notes,
      )
    : ''
}

// Where `status` leaves running Works out, one of them may be on the same Account.
const atLeast = () => (D.runningLeft ? 'at least ' : ''),
  running0 = (c) => `${atLeast()}${n(c, 'Work')} running`

const busy = (r) => D.running.filter((x) => x.workers.includes(r)),
  out = () => [...new Set([...D.signedOut.map((x) => x.account), ...D.accounts.filter((a) => a.state === 'signed-out').map((a) => a.ref)])]
