const live = (w) => !w.resetsAt || new Date(w.resetsAt) > clock()

// Over the ceiling of System with nothing used up.
// Judged by the windows that had not reset at the read: one that has reset since was in use then.
const reserve = (a) => {
  const L = a.windows.filter((w) => !w.resetsAt || new Date(w.resetsAt) > new Date(D.at))
  return a.state === 'over' && L.length > 0 && L.every((w) => w.used < 100)
}

const state = (a) => {
  if (a.saved) return `New sign-in saved at ${till(a.saved)}`
  const past = a.until && new Date(a.until) < clock()
  return (
    (reserve(a) ? 'Kept in reserve' : ST[a.state] || cap(a.state)) +
    (a.signedOutSince ? ', seen ' + ago(a.signedOutSince) + ' ago' : a.until && !past ? ' until ' + till(a.until) : '')
  )
}

const ready = (a) => a.state === 'headroom' || a.state === 'blind'

// What Home calls an Account: its label, or "Claude 2" for claude-code/2.
const COMMAND = /^(?:(claude)-code|(codex))\//,
  title = (r) => own(D.labels, r) ?? r.replace(COMMAND, (_, a, b) => cap1(a || b) + ' ')

// What an Account to sign in is called, in its row and where it is open: the same, or "Muse 1" for muse-website/1 by the place that
// the quota lists it under.
const signName = (r) => {
    const [, place, nth] = /^([^/]+)\/(.+)$/.exec(r) || []
    return title(r) !== r || !place ? title(r) : `${own(Object.fromEntries(GR), place) ?? cap(place)} ${nth}`
  },
  heads = (r) => (out().includes(r) ? signName(r) : title(r))

// The ref, where another name stands above it, and the email.
const ids = (a, name = title(a.ref)) => [name !== a.ref && a.ref, a.email].filter(Boolean).join(', ')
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

// Those of a reading that says anything of resets replace those of the names file. The reading counts also the ones
// its Provider did not name, and says that a named one without an end does not expire.
const unexpired = (a) => {
  const f = a.freeResets,
    L = (f ? f.known : a.resets || []).filter((r) => !r.until || new Date(r.until) > clock()).map((r) => ({ ...r, lasts: f && !r.until })),
    more = f ? f.available - f.known.length : 0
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

// The dialog of an Account. One that only `status` names, as signed out, has no more than that. The pane of Home, which shows one to
// sign in, leaves the fields to the dialog.
const accHtml = (r, pane) => {
  const a = D.accounts.find((x) => x.ref === r),
    sub = (t) => `<h2>${t}</h2>`,
    works =
      sub('Running') +
      (busy(r)
        .map((x) => work(x))
        .join('') + left() || none('Nothing is running.')),
    name = heads(r),
    who = ids(a || { ref: r }, name),
    top = pane && paneHead('', e(`Sign in ${name}`), gone(r)) + dim(who) + loginLink(r)
  if (!a)
    return `${top || `${sub(e(name))}${dim(who)}<p class="bad">${gone(r)}</p>${loginHtml(r)}`}${twinHtml(r)}${D.accountsUnknown ? `<p class="d gap">The Accounts are not known.</p>` : ''}${works}`
  const most = fuller(a),
    old = dated(a),
    L = a.windows.filter(live).sort((x, y) => (y === most) - (x === most))
  return `${top || `${sub(e(name))}<p class="d" id="who"${who ? '' : ' hidden'}>${e(who)}</p><div id="fld">${field(r)}</div>${a.state === 'headroom' && !a.saved ? '' : `<p class="${a.state === 'signed-out' && !a.saved ? 'bad' : 'd'}">${e(a.state === 'blind' && L.length && !a.saved ? 'Quota read at ' + till(L[0].readAt) : state(a))}</p>`}${loginHtml(r)}`}${twinHtml(r)}${dim(!L.length && ready(a) && (a.windows.length ? 'Reset since the last reading' : 'Gives no number'))}${L.length ? sub('Quota') + L.map((w) => meter({ ...w, blind: old, ceiling: a.ceiling })).join('') : ''}${resets(a, sub)}${works}`
}

// The Accounts that no command signs in, by the place where they sign in.
const others = () => D.accounts.filter((a) => !COMMAND.test(a.ref)),
  othersName = () => {
    const L = others()
    return n(L.length, (L.every((a) => /-website\//.test(a.ref)) ? 'website' : 'other') + ' account')
  }

const othersHtml = () => {
  const L = others(),
    known = GR.map((g) => g[0]),
    at = (a) => a.ref.split('/')[0],
    row = (a) => {
      const b = busy(a.ref).length,
        ends = expiring(a),
        who = [a.email, b && running0(b), ends && 'reset expires ' + again(ends)].filter(Boolean).join(', ')
      return `<button class="acc" data-acc="${e(a.ref)}"><span>${e(signName(a.ref))}${who ? `<br><span class="d">${e(who)}</span>` : ''}${ready(a) && !a.saved ? '' : `<br><span class="${ready(a) ? 'd' : 'bad'}">${e(state(a))}</span>`}</span></button>`
    }
  return `<h2>${othersName()}</h2>${[...GR, ...[...new Set(L.map(at))].filter((x) => !known.includes(x)).map((x) => [x, cap(x)])]
    .filter(([k]) => L.some((a) => at(a) === k))
    .map(
      ([k, h]) =>
        `<h3 class="gap">${e(h)}</h3>${box(
          L.filter((a) => at(a) === k)
            .map(row)
            .join(''),
        )}`,
    )
    .join('')}`
}
