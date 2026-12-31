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
    `Sign in ${title(r)}`,
    since ? ago(since) + ' ago' : '',
    undefined,
    at?.kind === 'sign' && at.key === r,
  )
}

// The questions that wait, in the order of the notes; the Accounts to sign in come after them.
const questionsNow = () => D.asked.filter((a) => mine(a))

// What stands in the pane: what was chosen, a row of the list or an Account, else the first that waits, which stays while it is in the
// list, whatever a read brings before it.
const atNow = () => {
  const at = S.at
  if (at?.kind === 'wait') {
    const a = D.asked.find((a) => askId(a) === at.key)
    if (a && mine(a)) return { ...at, a }
  }
  if (at?.kind === 'sign' && out().includes(at.key)) return at
  if (at?.kind === 'acc' && D.accounts.some((a) => a.ref === at.key)) return at
  const L = [...questionsNow().map((a) => ({ kind: 'wait', key: askId(a), a })), ...out().map((key) => ({ kind: 'sign', key }))],
    id = (x) => `${x.kind} ${x.key}`,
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

const paneHtml = (at) => (!at ? '' : at.kind === 'wait' ? askPane(at.a) : accHtml(at.key, at.kind))

// The list: what is wrong, the questions and the sign-ins, with `at` marked.
const homeList = (at) =>
  wrong() +
  questionsNow()
    .map((a) => askRow(a, at))
    .join('') +
  out()
    .map((r) => signRow(r, at))
    .join('')

const home = () => {
  const now = wide() ? atNow() : undefined,
    list = homeList(now),
    // With nothing in the list nothing is opened beside it either: in the wide layout the Accounts stand at the top then.
    at = list ? now : undefined,
    top = `<h1>${waits()}</h1><div class="cols home${wide() && !list ? ' idle' : ''}">${lane('lane-list', 'What waits for you', list)}`,
    last = () => lane('lane-system', 'Quota and release', quota(at))
  if (!wide()) return `${top}${last()}</div>`
  const k = at ? `${at.kind}-${at.key}` : 'none'
  return `${top}${lane('lane-' + k, 'What was chosen', paneHtml(at), ' pane')}${last()}</div>`
}
