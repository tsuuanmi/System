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
      : failing()
        ? CI.failing
        : 'All quiet'
}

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

// The questions that wait, in the order of the notes; the Accounts to sign in come after them.
const questionsNow = () => D.asked.filter((a) => mine(a) && !leaves(a) && !twins(a).length)

// What stands in the pane: the part of System that the address names, else what was chosen, else the first that waits, which stays
// while it is in the list, whatever a read brings before it. A chosen question whose pull requests are over and a Work that ended
// stay until another is chosen, so that what became of them is seen. `S.at` has the question and its key as they were read, and
// `S.first` the key.
const atNow = () => {
  const k = named0() ? S.under : partNamed(),
    at = S.at
  if (k && partIs(k)) return { kind: 'part', key: k }
  if (at?.kind === 'wait') {
    const i = R.asked.findIndex((a) => askId(a, R.asked) === at.key),
      now = D.asked[i],
      a = now || veiled(at.a)
    if (now) at.a = R.asked[i]
    if (mine(a) && (now ? !twins(now).length : settled(a))) return { ...at, key: now ? askId(now) : veiled(at.key), a }
  }
  if (at?.kind === 'sign' && out().includes(at.key)) return at
  if (at?.kind === 'run') {
    const w = rowOf(at.key) || veiled(W?.row)
    if (w && mine(w)) return at
  }
  const L = [...questionsNow().map((a) => ({ kind: 'wait', key: askId(a), a })), ...out().map((key) => ({ kind: 'sign', key }))],
    id = (x) => `${x.kind} ${x.a ? askId(R.asked[D.asked.indexOf(x.a)], R.asked) : x.key}`,
    now = L.find((x) => id(x) === S.first) || L[0]
  S.first = now && id(now)
  return now
}

// In the wide layout a choice takes the place of the part of System that the address names.
const pick = (at) => {
  S.at = at
  if (!wide()) return
  if (partNamed()) leave(true)
  draw()
}

// Whose it is, its whole name, as HTML, and when it began: what stands above the text of the pane.
const paneHead = (who, name, when) =>
  `${who ? `<p class="who d">${who}</p>` : ''}<h2>${name}</h2>${when ? `<p class="d">${e(when)}</p>` : ''}`

const paneHtml = (at) =>
  !at
    ? ''
    : at.kind === 'part'
      ? partHtml(at.key)
      : at.kind === 'wait'
        ? askPane(at.a)
        : at.kind === 'sign'
          ? accHtml(at.key, true)
          : workHtml(W, true)

// A line that opens a part of System: a link, with one fact at its right.
const partRow = ([id, k, name, value], bad, now) =>
  `<a class="it" id="${id}" href="#home?part=${k}"${now === id ? ' aria-current="true"' : ''}><span class="t">${name}</span>${value === '' ? '' : ` <span class="st${bad}">${e(value)}</span>`}</a>`

const group = (id, name, h) => (h ? `<section id="${id}"><h2>${name}</h2>${h}</section>` : '')

const home = () => {
  const at = wide() ? atNow() : undefined,
    asked = questionsNow(),
    name = naming(asked.map(asks)),
    runs = runningNow(),
    title0 = (r) => r.title || r.id,
    runName = naming(runs.map(title0)),
    check = looks().map(([id, ...x]) => ['look-' + id, ...x]),
    lines = [
      ['at-pulls', 'pulls', 'Pull requests', failing() || openPulls()],
      ['at-works', 'failed', `Done in ${period()}`, D.ended.succeeded],
      ['at-host', 'host', 'Release', releaseNow()],
    ],
    // Of the rows that open one part, the one that was pressed is marked, and else the first.
    same = [...check, ...lines].filter(([, k]) => at?.kind === 'part' && at.key === k).map(([id]) => id),
    now = same.includes(S.row) ? S.row : same[0],
    waiting =
      asked.map((a) => askRow(a, name, at)).join('') +
      out()
        .map((r) => signRow(r, at))
        .join(''),
    working =
      runs
        .map((r) =>
          item(
            'run-' + r.id,
            `run="${e(r.id)}"`,
            r.project,
            runName(title0(r)),
            lasts(clock() - new Date(r.since)),
            title0(r),
            at?.kind === 'run' && at.key === r.id,
          ),
        )
        .join('') + left()
  if (at?.kind === 'run' && W?.work !== at.key) W = reader({ work: at.key })
  // Where the title says that it is not known what waits, no line says that nothing does.
  const list =
      saidHere() +
      group('waits', 'For you', waiting || (hidden() ? '' : none('Nothing waits for you.'))) +
      group('runs', 'Running', working || (D.error || late() ? '' : none('Nothing runs.'))) +
      group('check', 'To check', check.map((x) => partRow(x, ' bad', now)).join('')),
    system =
      `<section id="quota" tabindex="-1">${quota()}</section>` +
      group('system', 'System', lines.map((x) => partRow(x, x[1] === 'pulls' && failing() ? ' bad' : '', now)).join('')) +
      (D.accounts.length || hide
        ? `<p class="end2"><button data-hide="1" role="switch" aria-checked="${hide}">Hide emails</button></p>`
        : ''),
    top = `<h1>${waits()}</h1><div class="cols home">${lane('lane-list', 'What waits and what runs', list)}`,
    last = () => lane('lane-system', 'Quota and System', system)
  if (!wide()) return `${top}${last()}</div>`
  // In a window without room for three columns the last two are one, which scrolls by itself.
  const k = at ? `${at.kind}-${at.key}` : 'none'
  lanes.push('beside-' + k)
  return `${top}<div class="beside" id="${e('beside-' + k)}">${lane('lane-' + k, 'What was chosen', paneHtml(at), ' pane')}${last()}</div></div>`
}
