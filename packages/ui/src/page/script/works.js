// A row of a published change opens its Work.
const opening = (id, h) => `<button class="open" data-work="${e(id)}">${h}</button>`

// What a running Work waits for or does now, and who works on it; and the Work in the dialog of an Account, which is words alone.
const doing = (r) =>
    r.waiting ? `Waiting for ${because(r.waiting)}` : r.atCheck ? 'At the Check' : r.step ? stepName(r.step) : 'Step not known',
  workersOf = (r) => tags(r.workers, r.waiting || r.atCheck ? '' : /^check(-\d+)?$/.test(r.step) ? '<span class="tag">Host</span>' : ''),
  work = (r) =>
    `<div class="li"><div>${dot(r.project)}<span${tip(r.title || r.id)}>${e(brief(r.title || r.id))}</span><br><span class="d">${e(doing(r))}, the Work began ${ago(r.since)} ago${r.project ? '' : ', no project'}</span></div><div>${workersOf(r)}</div></div>`

// What `status` left out may be of any Project and on any Account, so then none is not said.
const left = () => (D.runningLeft ? `<p class="d gap">${n(D.runningLeft, 'running Work')} not shown.</p>` : '')

// The running Works that Home shows, the newest first.
const runningNow = () => D.running.filter(mine).sort((a, b) => b.since.localeCompare(a.since))

// The published changes that no task shown here names: the last group of Tasks, which says where there may be more. While words are
// typed it has only those with them. Only what is a task's own holds a change: its Works and pull requests, or with only the words
// of `status` what `holds` has of them, pull requests by their numbers. `unsure` is where a task may have more than it tells; of
// those under Later, only one that waits: `byHand` is then true or false.
const changed = (p, typed) => {
  const held = new Set(
      D.tasks.flatMap((t) => [
        ...(t.works || []).map((w) => w.id),
        ...(t.prs || t.pulls.filter((x) => t.holds.includes(x.ref))).map((x) => x.url),
      ]),
    ),
    urls = new Set(),
    at = (w) => /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(w.url) || [],
    worded = (w) => D.tasks.filter((t) => (!w.project || t.project === w.project) && !t.works),
    its = (w) => worded(w).some((t) => t.holds.some((x) => [w.id, '#' + at(w)[2], at(w)[1] + '#' + at(w)[2]].includes(x))),
    unsure = (w) =>
      !(w.project
        ? D.tasksWhole.includes(w.project)
        : !D.listsLeft && !D.listsUnknown && !Object.keys({ ...D.tasksLeft, ...D.tasksUnknown }).length) ||
      worded(w).some(
        (t) =>
          t.column !== 'todo' &&
          (t.column !== 'later' || t.byHand !== undefined) &&
          (!t.holds.some((x) => x.includes('#')) || /\d more\b|…/.test(t.because)),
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
    name = naming(L.map((w) => w.title || w.id)),
    // Some may belong to a task, the Host lists not all that ended, or a Work of a Schedule may have published one.
    perhaps = L.some(unsure) || D.ended.cutAt || D.ended.scheduled
  return L.length
    ? groupOfRows(
        { k: 'changes', name: 'Other published changes', open: false, dotted: L.some((w) => dot(w.project)) },
        L.length,
        L.map(
          (w) =>
            `<div class="li"><div>${opening(w.id, `${dot(w.project)}<span${tip(w.title || w.id)}>${e(name(w.title || w.id))}</span><br><span class="d">Published${w.project ? '' : ', no project'}, ended ${till(w.at)}</span>`)}</div>${pr({ url: w.url, number: at(w)[2] ?? '' })}</div>`,
        ),
        perhaps ? '<p class="d gap">There may be more.</p>' : '',
      )
    : ''
}

// Where `status` leaves running Works out, one of them may be on the same Account.
const atLeast = () => (D.runningLeft ? 'at least ' : ''),
  running0 = (c) => `${atLeast()}${n(c, 'Work')} running`

const busy = (r) => D.running.filter((x) => x.workers.includes(r)),
  out = () => [...new Set([...D.signedOut.map((x) => x.account), ...D.accounts.filter((a) => a.state === 'signed-out').map((a) => a.ref)])]
