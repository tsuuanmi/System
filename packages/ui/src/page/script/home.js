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
  const c = D.asked.filter((a) => mine(a) && !settled(a) && !twins(a).length).length + out().length
  return c
    ? `${c}${hidden() ? '+' : ''} ${c === 1 && !hidden() ? 'thing' : 'things'} for you`
    : hidden()
      ? 'Not known what waits'
      : 'All quiet'
}

// That an Account is signed out, and since when that is known.
const gone = (r) => {
  const since = D.signedOut.find((x) => x.account === r)?.since ?? D.accounts.find((a) => a.ref === r)?.signedOutSince
  return since ? `Signed out, seen ${ago(since)} ago` : 'Signed out'
}

const signRow = (r) =>
  item('signin-' + r, `acc="${e(r)}"`, '', `Sign in ${title(r)}`, wide() ? '' : gone(r), undefined, [wide() && gone(r)])

// What a question may call an Account: its ref, "Muse 1" for muse-website/1, and its label, which may be that of another one
// too where the Accounts were not read. It is the label as it was read: hidden ones are all the same word.
const calls = (r, name) =>
  [r, r.replace(/(-(website|code))?\//, ' '), (!D.accountsUnknown && !lacks('worker.list') && own(R.labels, r)) || ''].some(
    (x) => x.toLowerCase() === name.toLowerCase(),
  )

// The Accounts that an entry asks to sign in again where it asks nothing else, in its first sentence, and the row of each asks that: every
// Account that it may mean has one. What follows that sentence is in the dialog of each. Options, a pull request and what was cut keep its row.
const twins = (shown) => {
  const a = R.asked[D.asked.indexOf(shown)],
    words = [a.question || a.note, a.recommend, a.rest].join(' '),
    name = !a.options && !a.cut && !a.linked && words.split('?').length === 2 && /^Sign in to ([^?]+) again\?(?=\s)/i.exec(words)?.[1],
    rows = out(),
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
