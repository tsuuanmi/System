// The first of its limit resets to expire within 48 hours.
const expiring = (a) =>
  unexpired(a)
    .map((r) => r.until)
    .filter((t) => t && new Date(t) - clock() <= 1728e5)
    .sort((a, b) => new Date(a) - new Date(b))[0]

const WINDOWS = ['five_hour', 'seven_day'],
  OLD = 36e5

// At the ceiling of System by its own reading, also where the Host does not say so yet.
const full = (a) => a.ceiling !== undefined && a.windows.some((w) => live(w) && w.used >= a.ceiling)

// When the shown numbers were read, where they are old or of an Account whose quota is not known.
const dated = (a) => {
  const t = a.windows.find(live)?.readAt
  return t && (a.state === 'blind' || new Date(D.at) - new Date(t) > OLD) ? t : undefined
}

// A window that is fuller than the two usual ones: it has a line of its own, and stands first in the dialog.
const fuller = (a) => {
  const L = a.windows.filter(live),
    two = L.filter((w) => WINDOWS.includes(w.name))
  return L.filter((w) => !two.includes(w) && two.every((x) => x.used < w.used)).sort((x, y) => y.used - x.used)[0]
}

// A time today, a day at most six days away, else a date.
const again = (t) =>
  dm(t) === dm(clock())
    ? hm(t)
    : Math.abs(new Date(t) - clock()) < 5184e5
      ? z({ weekday: 'short' }).format(new Date(t)) + ' ' + hm(t)
      : dm(t)

// The same, always with the time of day.
const soon = (t) => {
  const day = again(t),
    time = hm(t)
  return day.endsWith(time) ? day : day + ' ' + time
}

// When the last of its windows that are at the ceiling resets, where each says so.
const lowers = (a) => {
  const L = a.windows.filter((w) => live(w) && w.used >= a.ceiling).map((w) => w.resetsAt)
  return L.every(Boolean) ? L.sort((x, y) => new Date(y) - new Date(x))[0] : undefined
}

// Why an Account does no work now, which is nothing where only a time says so, and when it can again.
const halted = (a) =>
  a.state === 'signed-out'
    ? ['signed out']
    : !ready(a) && a.until && new Date(a.until) > clock()
      ? [undefined, a.until]
      : full(a) || reserve(a)
        ? ['at its ceiling', lowers(a)]
        : ready(a)
          ? []
          : [a.state === 'over' ? 'out of quota' : cap(a.state).toLowerCase()]

// A window in its line: its name, a meter, the percent and when it begins again. "~" stands before a number that is old, and one that has
// reset since the reading has none.
const windowRow = (w, old) => {
  const used = Math.round(w.used),
    [bar, says, when] = live(w)
      ? [`<span class="meter"><i data-w="${used}"></i></span>`, `${old ? '~' : ''}${used}%`, w.resetsAt ? again(w.resetsAt) : '']
      : ['<span></span>', '–', 'has reset']
  return `<span class="w"><span class="d">${e(own({ five_hour: '5 hours', seven_day: 'Week' }, w.name) ?? cap(w.name))}</span>${bar}<span class="st">${says}</span><span class="d">${when}</span></span>`
}

// Whether a command signs it in: it tells windows, or its Provider is no website.
const commanded = (a) => a.windows.length > 0 || !/^[^/]+-website\//.test(a.ref)

// An Account: its name with why it does no work now. One that a command signs in has beside that a line for each of its two usual windows,
// and for another that is fuller. Only one that is signed out has the colour of a fault: every other comes back by itself. `works` is one
// of a website that has nothing but its name.
const quotaRow = (a, at) => {
  const two = commanded(a),
    most = fuller(a),
    shown = two ? [...WINDOWS.flatMap((name) => a.windows.find((w) => w.name === name) ?? []), ...(most ? [most] : [])] : [],
    old = two && dated(a),
    ends = expiring(a),
    [stops, until] = halted(a),
    // A line that says when its window begins again says when the Account comes back.
    back = until && !shown.some((w) => live(w) && w.resetsAt && again(w.resetsAt) === again(until)) && 'back ' + again(until),
    why = [
      stops ?? (until && 'paused'),
      back,
      a.saved && state(a),
      two && !stops && !until && !a.windows.some(live) && 'quota not known',
      old && 'read ' + again(old),
      ends && 'reset expires ' + again(ends),
    ]
      .filter(Boolean)
      .join(', '),
    now = at?.kind === 'acc' && at.key === a.ref ? ' aria-current="true"' : '',
    html = `<button class="q${two ? ' two' : ''}" id="${e('quota-' + a.ref)}" data-quota="${e(a.ref)}"${now}><span class="nm"><span class="t">${e(title(a.ref))}</span>${why ? `<span class="${a.state === 'signed-out' ? 'bad' : 'd'}">${e(cap1(why))}</span>` : ''}</span>${shown.length ? `<span>${shown.map((w) => windowRow(w, old)).join('')}</span>` : ''}</button>`
  return { works: !two && !why, html }
}

// The Accounts of a Provider. Of a website, three or more that work are one line below the others, which opens to their rows.
const quotaRows = (L, at) => {
  const rows = L.map((a) => quotaRow(a, at)),
    ready = rows.filter((x) => x.works),
    html = (all) => all.map((x) => x.html).join('')
  return ready.length > 2
    ? html(rows.filter((x) => !x.works)) + fold('ready ' + L[0].ref.split('/')[0], `${ready.length} ready`, html(ready))
    : html(rows)
}

// The Accounts by their Provider, in the order of `GR` with an unknown one last. The first that a command signs in has a column, all others
// of these stand below each other in the second, and each website has its own. `at` is what stands in the pane.
const quota = (at) => {
  const of = (a) => a.ref.split('/')[0],
    others = [...new Set(D.accounts.map(of))].filter((k) => !GR.some(([x]) => x === k)).map((k) => [k, cap(k)]),
    all = [...GR, ...others]
      .map(([k, name]) => [name, D.accounts.filter((a) => of(a) === k).sort((a, b) => order(a.ref, b.ref))])
      .filter(([, L]) => L.length),
    told = all.filter(([, L]) => L.some(commanded)),
    column = (providers, more = '') =>
      providers.length
        ? `<div class="pv${more}">${providers.map(([name, L]) => `<section><h3>${e(name)}</h3>${quotaRows(L, at)}</section>`).join('')}</div>`
        : '',
    columns =
      column(told.slice(0, 1), ' two') +
      column(told.slice(1), ' two') +
      all
        .filter((one) => !told.includes(one))
        .map((one) => column([one]))
        .join('')
  return `<div class="qh"><h2 id="accounts" tabindex="-1">Accounts</h2><span class="d">Release ${e(D.host.release)}</span></div>${
    D.accountsUnknown ? none('The quota is not known.') : columns ? `<div class="qs">${columns}</div>` : none('No account is ready.')
  }`
}
