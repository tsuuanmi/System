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

// The windows of an Account, each a line: its name, a meter, the percent and when it begins again.
const windowRow = (w, name, old) => {
  const used = w && live(w) ? Math.round(w.used) : 0
  return `<span class="w"><span class="d">${name}</span><span class="meter"><i data-w="${used}"></i></span><span class="st">${w ? `${old ? '~' : ''}${used}%` : '–'}</span><span class="d">${w?.resetsAt && live(w) ? again(w.resetsAt) : ''}</span></span>`
}

// An Account: its name with why it does no work now, and beside it a line for the window that runs and one for the week. One of a
// website has no quota that is known, and is its name with that alone.
const quotaRow = (a) => {
  const old = dated(a),
    ends = expiring(a),
    two = COMMAND.test(a.ref),
    why = [
      two && halted(a) ? halted(a).replace(/(, )?back .*$/, '') || 'paused' : halted(a),
      two && !a.windows.length && !halted(a) && 'quota not known',
      old && 'read ' + again(old),
      ends && 'reset expires ' + again(ends),
    ]
      .filter(Boolean)
      .join(', '),
    of = (name) => a.windows.find((w) => w.name === name),
    name = `<span class="nm"><span class="t">${e(signName(a.ref))}</span>${why ? `<span class="${a.state === 'signed-out' ? 'bad' : 'd'}">${e(cap1(why))}</span>` : ''}</span>`
  return `<button class="q${two ? ' two' : ''}" id="${e('quota-' + a.ref)}" data-acc="${e(a.ref)}">${name}${two ? `<span class="ws">${windowRow(of('five_hour'), '5 hours', old)}${windowRow(of('seven_day'), 'Week', old)}</span>` : ''}</button>`
}

// The Accounts by their Provider, each a column: first those with a quota, then the websites.
const quota = () => {
  const at = (a) => a.ref.split('/')[0],
    names = Object.fromEntries([['claude-code', 'Claude'], ['codex', 'Codex'], ...GR]),
    all = [...new Set([...Object.keys(names), ...D.accounts.map(at)])].filter((k) => D.accounts.some((a) => at(a) === k)),
    unknown = D.accountsUnknown ? none(`The quota is not known.`) : D.accounts.length ? '' : none('No account is ready.')
  return `<div class="qh"><h2>Accounts</h2><span class="d">Release ${e(D.host.release)}</span></div>${
    unknown ||
    `<div class="qs">${all
      .map((k) => {
        const L = D.accounts.filter((a) => at(a) === k).sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }))
        return `<section class="pv${COMMAND.test(L[0].ref) ? ' two' : ''}"><h3>${e(own(names, k) ?? cap(k))}</h3>${L.map(quotaRow).join('')}</section>`
      })
      .join('')}</div>`
  }`
}
