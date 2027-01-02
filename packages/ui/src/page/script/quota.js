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

// A window in the line of its Account: a meter, the percent and when it begins again. "~" stands before a number that is old, and one that has
// reset since the reading has none.
const windowCells = (w, old) => {
  const used = Math.round(w.used),
    [bar, says, when] = live(w)
      ? [`<span class="meter"><i data-w="${used}"></i></span>`, `${old ? '~' : ''}${used}%`, w.resetsAt ? again(w.resetsAt) : '']
      : ['<span></span>', '–', 'has reset']
  return `${bar}<span class="st">${says}</span><span class="d">${when}</span>`
}

// Whether a command signs it in: it tells windows, or its Provider is no website.
const commanded = (a) => a.windows.length > 0 || !/^[^/]+-website\//.test(a.ref)

// An Account in one line: its name with its week, or without one its fullest window by its name; in place of that why it does no work now, or
// that its quota is not known. Only one that is signed out has the colour of a fault: every other comes back by itself. `works` is one of a
// website that has nothing but its name.
const quotaRow = (a, at) => {
  const [stops, until] = halted(a),
    L = a.windows.filter(live),
    week = a.windows.find((w) => w.name === 'seven_day'),
    w = week ?? L.sort((x, y) => y.used - x.used)[0],
    why = a.saved
      ? state(a)
      : stops || until
        ? cap1(stops ?? 'paused') + (until ? ', back ' + again(until) : '')
        : commanded(a) && !L.length
          ? 'Quota not known'
          : '',
    now = at?.kind === 'acc' && at.key === a.ref ? ' aria-current="true"' : '',
    html = `<button class="q" id="${e('quota-' + a.ref)}" data-quota="${e(a.ref)}"${now}><span class="nm"><span class="t">${e(title(a.ref))}</span>${!why && w && !week ? `<span class="d">${e(own({ five_hour: '5 hours' }, w.name) ?? cap(w.name))}</span>` : ''}</span>${
      why ? `<span class="st${a.state === 'signed-out' && !a.saved ? ' bad' : ''}">${e(why)}</span>` : w ? windowCells(w, dated(a)) : ''
    }</button>`
  return { works: !why && !w, html }
}

// The Accounts by their Provider, in the order of `GR` with an unknown one last, and below them those of websites that work as one row, which
// opens to their names. `at` is what stands in the pane.
const quota = (at) => {
  const of = (a) => a.ref.split('/')[0],
    rank = (a) => GR.findIndex(([k]) => k === of(a)) + 1 || 99,
    rows = [...D.accounts].sort((a, b) => rank(a) - rank(b) || order(a.ref, b.ref)).map((a) => quotaRow(a, at)),
    html = (works) =>
      rows
        .filter((x) => x.works === works)
        .map((x) => x.html)
        .join(''),
    ready = html(true)
  return `<div class="qh"><h2 id="accounts" tabindex="-1">Accounts</h2><span class="d">Release ${e(D.host.release)}</span></div>${
    D.accountsUnknown
      ? none('The quota is not known.')
      : html(false) +
          (ready &&
            fold(
              'ready websites',
              `<span class="t">Websites</span><span class="st">${rows.filter((x) => x.works).length} ready</span>`,
              ready,
            )) || none('No account is ready.')
  }`
}
