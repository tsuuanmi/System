// The first of its limit resets to expire within 48 hours.
const expiring = (a) =>
  unexpired(a)
    .map((r) => r.until)
    .filter((t) => t && new Date(t) - clock() <= 1728e5)
    .sort((a, b) => new Date(a) - new Date(b))[0]

const WINDOWS = ['five_hour', 'seven_day'],
  OLD = 36e5

// At the ceiling of System by its own reading, also where the Host does not say so yet; and whether it can take work.
const full = (a) => a.ceiling !== undefined && a.windows.some((w) => live(w) && w.used >= a.ceiling),
  able = (a) => ready(a) && !full(a)

// When the shown numbers were read, where they are old or of an Account whose quota is not known.
const dated = (a) => {
  const t = a.windows.find(live)?.readAt
  return t && (a.state === 'blind' || new Date(D.at) - new Date(t) > OLD) ? t : undefined
}

// A window that is fuller than the two usual ones: it stands first in the dialog.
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

// Why an Account cannot work, and when it can.
const halted = (a) =>
  a.state === 'signed-out'
    ? 'signed out'
    : !ready(a) && a.until && new Date(a.until) > clock()
      ? 'back ' + again(a.until)
      : full(a) || reserve(a)
        ? ['at its ceiling', lowers(a) && 'back ' + again(lowers(a))].filter(Boolean).join(', ')
        : !ready(a)
          ? (ST[a.state] || cap(a.state)).toLowerCase()
          : ''

// One line: the name, with why it does no work now below it, a meter and the percent of the fullest window. Only one that is signed out
// has the colour of a fault: every other comes back by itself. "~" stands before a number that is old.
const quotaRow = (a) => {
  const [top] = a.windows.filter(live).sort((x, y) => y.used - x.used),
    old = dated(a),
    ends = expiring(a),
    out = a.state === 'signed-out',
    why = [halted(a) || (top ? '' : 'quota not known'), old && 'read ' + again(old), ends && 'reset expires ' + again(ends)]
      .filter(Boolean)
      .join(', '),
    used = top && Math.round(top.used)
  return `<button class="q" id="${e('quota-' + a.ref)}" data-acc="${e(a.ref)}"><span class="nm">${e(title(a.ref))}${why ? `<br><span class="${out ? 'bad' : 'd'}">${e(cap1(why))}</span>` : ''}</span>${top ? `<span class="meter"><i data-w="${used}"></i></span>` : '<span></span>'}<span class="st">${top ? `${old ? '~' : ''}${used}%` : '–'}</span></button>`
}

const quota = () => {
  const L = D.accounts.filter((a) => COMMAND.test(a.ref)),
    unknown = D.accountsUnknown ? none(`The quota is not known.`) : D.accounts.length ? '' : none('No account is ready.')
  return `<h2>Quota used</h2>${unknown || [...L.filter(able), ...L.filter((a) => !able(a))].map(quotaRow).join('') + (others().length ? `<button class="it" id="others" data-others="1"><span class="t">${othersName()}</span></button>` : '')}`
}
