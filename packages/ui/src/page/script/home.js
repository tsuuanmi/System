// What may hide a question or a sign-in: what was left out or not read, and what came since a view that is old.
const hidden = () =>
  D.askedLeft ||
  D.askedUnknown ||
  D.askedUnread.length ||
  D.askedMore?.length ||
  D.asked.some((a) => a.cut && mine(a)) ||
  D.signedOutLeft ||
  D.error ||
  late()

const waits = () => {
  const c = questionsNow().length + out().length
  return c ? `${n(c, 'thing')} for you` : hidden() ? 'Not known what waits' : 'Nothing waits for you'
}

// A view this old tells how System was, not how it is. `agedAs` is what the page last drew.
let agedAs = false
const late = () => clock() - new Date(D.at) > 6e5

// What is wrong with the Host, and what was not read, where that may hide something that waits.
const wrong = () => {
  const L = [
    ...D.unknown.map(line0),
    D.namesFailed && `The names could not be read: ${D.namesFailed}`,
    D.askedLeft && `The notes of ${n(D.askedLeft, 'more Project')} are not shown`,
    D.askedMore?.length && `The notes of ${D.askedMore.join(', ')} hold more than is shown`,
    D.signedOutLeft && `${n(D.signedOutLeft, 'more sign-in')} not shown`,
  ].filter(Boolean)
  return (
    (D.host.ready ? '' : bad('The Host is not ready.')) +
    D.host.problems.map((x) => bad(cap1(times(x)))).join('') +
    (hidden() && L.length ? fold('unread', 'Something more may wait', L.map(dim).join('')) : '')
  )
}

// A line of what was not read begins with the operation that failed: it is named as the page names it.
const line0 = (x) =>
  x.replace(
    /^(host\.status|worker\.list|research\.list|work\.list|work\.show|todo\.list)(?: ([^:,]+))?/,
    (_, op, of) => cap1(OPS[op]) + (of ? ` (${D.running.find((r) => r.id === of)?.title || of})` : ''),
  )

// That an Account is signed out, and since when that is known.
const signedOutAt = (r) => D.signedOut.find((x) => x.account === r)?.since ?? D.accounts.find((a) => a.ref === r)?.signedOutSince
const gone = (r) => {
  const since = signedOutAt(r)
  return since ? `Signed out, seen ${ago(since)} ago` : 'Signed out'
}

const signRow = (r, at) => {
  const since = signedOutAt(r)
  return item(
    'signin-' + r,
    `sign="${e(r)}"`,
    '',
    `Sign in ${signName(r)}`,
    since ? ago(since) + ' ago' : '',
    undefined,
    at?.kind === 'sign' && at.key === r,
  )
}

// What a question may call an Account: its ref, "Muse 1" for muse-website/1, and its label, which may be that of another one
// too where the Accounts were not read. It is the label as it was read: hidden ones are all the same word.
const calls = (r, name) =>
  [r, r.replace(/(-(website|code))?\//, ' '), (!D.accountsUnknown && own(R.labels, r)) || ''].some(
    (x) => x.toLowerCase() === name.toLowerCase(),
  )

// The Accounts that an entry asks to sign in again where it asks nothing else, in its first sentence, and the row of each asks that: every
// Account that it may mean has one, or has a new sign-in that answers it. What follows that sentence is in the dialog of each. Options, a pull request and what was cut keep its row.
const twins = (shown) => {
  const a = R.asked[D.asked.indexOf(shown)],
    words = [a.question || a.note, a.recommend, a.rest].join(' '),
    name = !a.options && !a.cut && !a.linked && words.split('?').length === 2 && /^Sign in to ([^?]+) again\?(?=\s)/i.exec(words)?.[1],
    rows = [...out(), ...D.accounts.filter((x) => x.saved).map((x) => x.ref)],
    L = name ? [...new Set([...rows, ...D.accounts.map((x) => x.ref)])].filter((r) => calls(r, name)) : []
  return L.every((r) => rows.includes(r)) ? L : []
}

const twinHtml = (r) =>
  D.asked
    .filter((a) => twins(a).includes(r))
    .map(
      (a) =>
        `<p class="d gap">${e([a.project, askedAt(a)].filter(Boolean).join(', '))}</p><div class="note say">${prose([a.question || a.note, a.recommend && 'Recommend: ' + a.recommend, a.rest].filter(Boolean).join('\n'))}</div>`,
    )
    .join('')

// The questions that wait, in the order of the notes; the Accounts to sign in come after them.
const questionsNow = () => D.asked.filter((a) => mine(a) && !twins(a).length)

// What stands in the pane: what was chosen, else the first that waits, which stays while it is in the list, whatever a read brings
// before it. `S.at` has the key of a question as it was read, and so has `S.first`.
const atNow = () => {
  const at = S.at
  if (at?.kind === 'wait') {
    const a = D.asked[R.asked.findIndex((a) => askId(a, R.asked) === at.key)]
    if (a && mine(a) && !twins(a).length) return { ...at, key: askId(a), a }
  }
  if (at?.kind === 'sign' && out().includes(at.key)) return at
  const L = [...questionsNow().map((a) => ({ kind: 'wait', key: askId(a), a })), ...out().map((key) => ({ kind: 'sign', key }))],
    id = (x) => `${x.kind} ${x.a ? askId(R.asked[D.asked.indexOf(x.a)], R.asked) : x.key}`,
    now = L.find((x) => id(x) === S.first) || L[0]
  S.first = now && id(now)
  return now
}

const pick = (at) => {
  S.at = at
  if (wide()) draw()
}

// Whose it is, its whole name, as HTML, and when it began: what stands above the text of the pane.
const paneHead = (who, name, when) =>
  `${who ? `<p class="who d">${who}</p>` : ''}<h2>${name}</h2>${when ? `<p class="d">${e(when)}</p>` : ''}`

const paneHtml = (at) => (!at ? '' : at.kind === 'wait' ? askPane(at.a) : accHtml(at.key, true))

const home = () => {
  const at = wide() ? atNow() : undefined,
    list =
      wrong() +
      questionsNow()
        .map((a) => askRow(a, at))
        .join('') +
      out()
        .map((r) => signRow(r, at))
        .join(''),
    system =
      `<section id="quota" tabindex="-1">${quota()}</section><p class="d end2">Release ${e(D.host.release)}</p>` +
      (D.accounts.length || hide ? `<p><button data-hide="1" role="switch" aria-checked="${hide}">Hide emails</button></p>` : ''),
    top = `<h1>${waits()}</h1><div class="cols home">${lane('lane-list', 'What waits for you', list)}`,
    last = () => lane('lane-system', 'Quota and release', system)
  if (!wide()) return `${top}${last()}</div>`
  // In a window without room for three columns the last two are one, which scrolls by itself.
  const k = at ? `${at.kind}-${at.key}` : 'none'
  lanes.push('beside-' + k)
  return `${top}<div class="beside" id="${e('beside-' + k)}">${lane('lane-' + k, 'What was chosen', paneHtml(at), ' pane')}${last()}</div></div>`
}
