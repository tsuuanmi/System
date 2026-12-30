// What a running Work waits for or does now, and who works on it; and the Work in the dialog of an Account, which is words alone.
const doing = (r) =>
    r.waiting ? `Waiting for ${because(r.waiting)}` : r.atCheck ? 'At the Check' : r.step ? stepName(r.step) : 'Step not known',
  work = (r) =>
    `<div class="li"><div>${dot(r.project)}<span${tip(r.title || r.id)}>${e(brief(r.title || r.id))}</span><br><span class="d">${e(doing(r))}, began ${moment(r.since)}</span></div></div>`

// What `status` left out may be of any Project and on any Account, so then none is not said.
const left = () => (D.runningLeft ? `<p class="d gap">${n(D.runningLeft, 'running Work')} not shown.</p>` : '')

// The running Works that no task holds, the newest first.
const loose = () => {
  const held = new Set(D.tasks.flatMap((t) => (t.works || []).map((w) => w.id)))
  return D.running.filter((w) => mine(w) && !held.has(w.id)).sort((a, b) => b.since.localeCompare(a.since))
}

// Where `status` leaves running Works out, one of them may be on the same Account.
const atLeast = () => (D.runningLeft ? 'at least ' : ''),
  running0 = (c) => `${atLeast()}${n(c, 'Work')} running`

const busy = (r) => D.running.filter((x) => x.workers.includes(r)),
  out = () => [...new Set([...D.signedOut.map((x) => x.account), ...D.accounts.filter((a) => a.state === 'signed-out').map((a) => a.ref)])]
