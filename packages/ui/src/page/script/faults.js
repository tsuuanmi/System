// The day of a time in the zone of every time of the page; a day alone is that day.
const dateOf = (t) => {
  if (/^\d{4}-\d\d-\d\d$/.test(t)) return t
  const d = new Date(t)
  return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join('-')
}

// Where the repair of a fault stands, and its pull request: the open one, else the last that was merged, else closed.
const stands = (t) => {
  const of = (s) => t.prs?.filter((p) => p.state === s).pop(),
    o = of('open'),
    m = of('merged'),
    c = of('closed'),
    known = o && D.pulls.find((p) => p.url === o.url)
  return [
    o
      ? `${known?.draft ? 'draft' : 'open'} #${o.number}`
      : t.column === 'done'
        ? m
          ? 'merged'
          : 'done'
        : ({ todo: 'to do', progress: 'being repaired', unknown: 'not known' }[t.column] || t.column) +
          (c && !m ? `, #${c.number} closed` : ''),
    o || m || c,
  ]
}

// The faults that System found in itself and that are open or were done today, the open ones first.
const faultRows = () => {
    const today = dateOf(clock()),
      over = (t) => t.column === 'done'
    return D.tasks
      .filter((t) => t.found && mine(t) && (!over(t) || (t.doneAt && dateOf(t.doneAt) === today)))
      .sort((a, b) => over(a) - over(b) || b.found.localeCompare(a.found))
  },
  // How many it found today, and a row for each. What was not read, and what came since a view that is old, may hold more.
  faults = () => {
    const today = dateOf(clock()),
      c = D.tasks.filter((t) => t.found === today && mine(t)).length,
      unread = D.foundUnknown,
      unsure = unread || D.error || late(),
      L = faultRows(),
      most = 3,
      name = naming(L.map((t) => t.title))
    return `<div class="found"><p class="d">${c ? `System found ${unsure ? 'at least ' : ''}${n(c, 'fault')} in itself today` : unsure ? `It is not known whether System found a fault in itself today.${unread ? ' ' + WHY : ''}` : chosen() ? '' : 'Nothing found in System today'}</p>${L.slice(
      0,
      most,
    )
      .map((t) => {
        const [says, p] = stands(t)
        return `<a class="it"${tip(t.title)} id="found-${e(t.project)}-${e(t.id)}" href="${link(p?.url) ? e(p.url) : to0(t)}">${dot(t.project)}<span class="t">${e(name(t.title))}</span> <span class="st">${e(says)}</span></a>`
      })
      .join('')}${L.length > most ? `<p class="d"><a href="#tasks">${L.length - most} more in Tasks</a></p>` : ''}</div>`
  }
