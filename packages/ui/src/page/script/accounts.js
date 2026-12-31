const live = (w) => !w.resetsAt || new Date(w.resetsAt) > clock()

// Over the ceiling of System with nothing used up.
// Judged by the windows that had not reset at the read: one that has reset since was in use then.
const reserve = (a) => {
  const L = a.windows.filter((w) => !w.resetsAt || new Date(w.resetsAt) > new Date(D.at))
  return a.state === 'over' && L.length > 0 && L.every((w) => w.used < 100)
}

// How it stands, in the words of Home: nothing where it takes Works and its quota is known.
const state = (a) => {
  if (a.saved) return `New sign-in saved at ${till(a.saved)}`
  if (a.state === 'signed-out') return gone(a.ref)
  const [stops, until] = halted(a),
    read = a.windows.find(live)?.readAt
  if (stops || until) return cap1(stops ?? 'paused') + (until ? ' until ' + till(until) : '')
  return a.state !== 'blind' ? '' : read ? 'Quota read at ' + till(read) : 'Quota not known'
}

const ready = (a) => a.state === 'headroom' || a.state === 'blind'

// What an Account is called on every page: its label, or "Muse 1" for muse-website/1 by the Provider that the quota lists it under.
const title = (r) => {
  const [, place, nth] = /^([^/]+)\/(.+)$/.exec(r) || []
  return own(D.labels, r) ?? (place ? `${own(Object.fromEntries(GR), place) ?? cap(place)} ${nth}` : r)
}

// The ref, where another name stands above it, and the email.
const ids = (a) => [title(a.ref) !== a.ref && a.ref, a.email].filter(Boolean).join(', ')
const row = (name, under, bar, at) =>
  `<div class="use"><span>${e(name)}${under
    .filter(Boolean)
    .map((x) => `<br><span class="d">${e(x)}</span>`)
    .join('')}</span>${bar}<span class="up">${at}</span></div>`

const meter = (w) =>
  row(
    own(QN, w.name) || cap(w.name),
    [
      cap1([w.resetsAt && 'resets ' + till(w.resetsAt), w.blind && 'read at ' + till(w.readAt)].filter(Boolean).join(', ')),
      w.ceiling !== undefined && `System stops at ${w.ceiling}%`,
    ],
    `<span class="meter"><i data-w="${Math.round(w.used)}"></i>${w.ceiling === undefined ? '' : `<b data-c="${e(w.ceiling)}"></b>`}</span>`,
    `${Math.round(w.used)}% used`,
  )

// The free resets of a reading. It counts also the ones its Provider did not name, and says that a named one without an end does
// not expire.
const unexpired = (a) => {
  const { known, available } = a.freeResets ?? { known: [], available: 0 },
    L = known.filter((r) => !r.until || new Date(r.until) > clock()).map((r) => ({ ...r, lasts: !r.until })),
    more = available - known.length
  return more > 0 ? [...L, { count: more }] : L
}

// Resets alike in name and expiry share a row that counts them.
const resets = (a, sub) => {
  const alike = new Map()
  for (const r of unexpired(a)) {
    const k = JSON.stringify([r.name, r.until, r.lasts]),
      x = alike.get(k),
      c = r.count ?? 1
    if (x) x.count += c
    else alike.set(k, { ...r, count: c })
  }
  return alike.size
    ? sub('Limit resets') +
        [...alike.values()]
          .map((r) =>
            row(
              r.name || 'Limit reset',
              [r.until ? 'expires ' + till(r.until) : r.lasts ? 'does not expire' : 'expiry not known'],
              '',
              r.count + ' available',
            ),
          )
          .join('')
    : ''
}

// The dialog of an Account. One that only `status` names, as signed out, has no more than that. The pane of Home, where `pane` says whether
// it is one to sign in ("sign") or one that was pressed among the Accounts ("acc"), leaves the fields to the dialog.
const accHtml = (r, pane) => {
  const a = D.accounts.find((x) => x.ref === r),
    sub = (t) => `<h2>${t}</h2>`,
    name = title(r),
    who = ids(a || { ref: r }),
    says = a ? state(a) : gone(r),
    top =
      pane === 'sign'
        ? paneHead('', e(`Sign in ${name}`), gone(r)) + dim(who) + loginLink(r)
        : sub(e(name)) +
          dim(who) +
          (!a || (a.state === 'signed-out' && !a.saved) ? bad(says) : dim(says)) +
          (pane ? loginLink(r) : loginHtml(r))
  if (!a) return `${top}${D.accountsUnknown ? `<p class="d gap">The Accounts are not known.</p>` : ''}`
  const most = fuller(a),
    old = dated(a),
    L = a.windows.filter(live).sort((x, y) => (y === most) - (x === most))
  return `${top}${dim(!L.length && ready(a) && (a.windows.length ? 'Reset since the last reading' : a.state === 'headroom' && 'Gives no number'))}${L.length ? sub('Quota') + L.map((w) => meter({ ...w, blind: old, ceiling: a.ceiling })).join('') : ''}${resets(a, sub)}`
}
