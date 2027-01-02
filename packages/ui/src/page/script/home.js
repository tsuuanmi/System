// What may hide a question or a sign-in: what was left out or not read, and what came since a view that is old.
const hidden = () => D.askedLeft || D.signedOutLeft || answersUnread() || D.error || late()

// Whether a direction or a result may be in what was not read.
const answersUnread = () => {
    const { refused, more, left } = studied(),
      of = (x) => !x.project || mine(x)
    return (
      left.some(of) ||
      more.some((x) => of(x) && x.part === 'research/directions') ||
      refused.some((x) => of(x) && /^(projects|research|research\/(directions(\/.*)?|outcomes\.yml))$/.test(x.file))
    )
  },
  // Whether `inbox/` or a press that waits there was not read: that hides nothing, but what was answered may stand here again.
  pressUnread = () => studied().refused.some((x) => mine(x) && /^research\/inbox(\/[^/]*\.json)?$/.test(x.file))

const waits = (L) => {
  const c = L.filter((x) => x.waits).length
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
    D.askedLeft && `${n(D.askedLeft, 'more question')} not shown`,
    D.signedOutLeft && `${n(D.signedOutLeft, 'more sign-in')} not shown`,
    answersUnread() && 'Some directions or results of research were not read',
  ].filter(Boolean)
  return (
    (D.host.ready ? '' : bad('The Host is not ready.')) +
    D.host.problems.map((x) => bad(cap1(times(x)))).join('') +
    (pressUnread() ? bad('Some of your answers on research were not read, and stand here as not given.') : '') +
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

// The rows of Home.

const WORDS = { sign: 'Sign in', ask: 'Question', built: 'Used?', result: 'Result', direction: 'Direction' },
  // The ID of a result, also of one that no press can name.
  resultId = (r) => `wait-result-${r.id ? resultKey(r) : `${r.project}/${r.topic}/#${r.what.replace(/[\ud800-\udfff]/g, '')}`}`,
  rowOfPress = (body, thing) => `wait-${body.kind === 'answer' ? 'result' : 'direction'}-${thing}`,
  asksNowUse = (r) => WAITS.includes(r.kind) && r.state === 'done' && !isUnused(r)

// The results of the goals that wait, or were answered here since the last read: those that were built, the first to count as not used
// first and one of which that is not known last, then the proposed ones by their goal, the best evidence first. An answered one stands
// where it stood.
const resultRows = (goals) => {
  const seen = new Map(),
    L = goals.flatMap((x) =>
      x.topics.flatMap((t) =>
        t.results.flatMap((r) => {
          const first = resultId(r),
            waits = waitsNow(r) || asksNowUse(r),
            as = (!waits && S.answered.get(first)?.r) || r
          if (!waits && as === r) return []
          // Two that no press can name can say the same.
          const nth = (seen.get(first) || 0) + 1
          seen.set(first, nth)
          return [
            {
              id: nth > 1 ? `${first} ${nth}` : first,
              kind: as.state === 'done' ? 'built' : 'result',
              project: r.project,
              name: brief(r.what),
              whole: r.what,
              goal: x.row,
              of: t.goal ?? x.title,
              thing: resultKey(r),
              waits,
              says: waits ? '' : stateSays(r),
              rank: as.state === 'done' ? +new Date(as.unusedFrom ?? 8e15) : rankOf(as),
              r,
              t,
            },
          ]
        }),
      ),
    ),
    of = (kind) => L.filter((x) => x.kind === kind)
  return [
    ...of('built').sort((a, b) => a.rank - b.rank),
    ...goals.flatMap((x) =>
      of('result')
        .filter((y) => y.goal === x.row)
        .sort((a, b) => a.rank - b.rank),
    ),
  ]
}

// Everything that waits, a row for each thing, what stops work first: the Accounts to sign in, the questions, the longest waiting first,
// the results, then the proposed directions. What was answered here stays until the next read, and until then all keep their place and
// their goal, with what came since below them.
const homeRows = () => {
  const goals = places(),
    L = [
      ...out().map((r) => ({ id: 'signin-' + r, kind: 'sign', name: title(r), waits: true, r })),
      ...D.asked
        .filter(mine)
        .map((a) => ({ id: askId(a), kind: 'ask', project: a.project, name: brief(a.question), whole: flat(a.question), waits: true, a })),
      ...resultRows(goals),
      ...goals
        .filter((x) => x.direction && (x.state === 'proposed' || S.answered.has('wait-' + x.row)))
        .map((x) => ({
          id: 'wait-' + x.row,
          kind: 'direction',
          project: x.project,
          name: brief(x.title),
          whole: x.title,
          thing: x.key,
          waits: x.state === 'proposed',
          says: x.state === 'proposed' ? '' : stateSays(x),
          x,
        })),
    ]
  if (S.answered.size) {
    for (const x of L) if (!S.rows.has(x.id)) S.rows.set(x.id, x.goal)
    const at = new Map([...S.rows.keys()].map((id, i) => [id, i]))
    return L.map((x) => ({ ...x, goal: S.rows.get(x.id) })).sort((a, b) => at.get(a.id) - at.get(b.id))
  }
  S.rows = new Map(L.map((x) => [x.id, x.goal]))
  return L
}

// The rows that are seen: of the results of a goal three, and in the place of the next one a row that has the rest (`rest`), until it is pressed.
const OF_GOAL = 3,
  folded = (L) => {
    const seen = new Map(),
      rests = new Map()
    return L.flatMap((x) => {
      if (!x.goal) return [x]
      const nth = (seen.get(x.goal) || 0) + 1
      seen.set(x.goal, nth)
      if (nth <= OF_GOAL || S.more['rest ' + x.goal]) return [x]
      const had = rests.get(x.goal)
      if (had) had.rest.push(x)
      else rests.set(x.goal, { rest: [x] })
      return had ? [] : [rests.get(x.goal)]
    })
  },
  unfold = (goal) => {
    const first = folded(homeRows()).find((x) => x.rest?.[0].goal === goal)?.rest[0]
    S.more['rest ' + goal] = true
    draw()
    if (first) $(first.id)?.focus()
  }

// The address of a row on a phone, where what it opens is a page of its own, and the ID of the row that an address names.
const homeTo = (x) => '#home?open=' + encodeURIComponent(x.id),
  openedHome = (hash = location.hash) => {
    const [, id] = /^#home\?open=(.+)$/.exec(hash) || []
    try {
      return id && decodeURIComponent(id)
    } catch {}
  },
  openHome = (L) => {
    const id = openedHome()
    return id && (L || homeRows()).find((x) => x.id === id)
  }

const homeRow = (x, at) => {
  if (x.rest) {
    const [{ goal, project, of }] = x.rest,
      c = x.rest.filter((y) => y.waits).length
    return c
      ? `<button class="it" id="rest-${e(goal)}" data-rest="${e(goal)}"${tip(`${c} more of ${of}`)}>${rowDot(project)}<span><span class="t">${c} more</span></span></button>`
      : ''
  }
  const html = `${tip(x.whole ?? x.name)}${at?.row === x ? ' aria-current="true"' : ''}>${rowDot(x.project)}<span><span data-fit="" class="t">${e(x.name)}</span></span><span class="st">${x.says || WORDS[x.kind]}</span>`
  return wide()
    ? `<button class="it" id="${e(x.id)}" data-open="${e(x.id)}"${html}</button>`
    : `<a class="it" id="${e(x.id)}" href="${e(homeTo(x))}"${html}</a>`
}

// What stands in the pane: what the address names or was chosen, a row of the list or an Account, else the first that waits, which stays
// while it is in the list, whatever a read brings before it.
const atNow = (L) => {
  const at = S.at,
    row = openHome(L) || (at?.kind === 'row' && L.find((x) => x.id === at.key))
  if (row) return { kind: 'row', key: row.id, row }
  if (at?.kind === 'acc' && D.accounts.some((a) => a.ref === at.key)) return at
  const open = L.filter((x) => x.waits),
    now = open.find((x) => x.id === S.first) || open[0]
  S.first = now?.id
  return now && { kind: 'row', key: now.id, row: now }
}

const pick = (at) => {
  S.at = at
  // The address of a thing that a phone opened names it no more.
  if (openedHome()) moveTo('#home')
  draw()
}
// The address changes without a new entry in the history.
const moveTo = (hash) => {
  history.replaceState(history.state, '', hash)
  last = hash
}
const focusOn = (x) => {
  if (!x) return
  if (/^H\d$/.test(x.tagName)) x.tabIndex = -1
  x.focus?.({ preventScroll: true })
}

// The row of this ID, and whether what it opens is what is open now.
const openIs = (id) => {
  const L = homeRows(),
    row = L.find((x) => x.id === id)
  return row && { row, open: (wide() ? atNow(L)?.key : openedHome()) === id }
}

// The row of a thing that was pressed here stays until the next read, and what it opens where that is open. A read that was begun or
// lost before is not that one.
const staysHome = ({ row, open }) => {
  renews = false
  if (!S.answered.has(row.id)) S.answered.set(row.id, { r: row.r })
  if (open) S.at = { kind: 'row', key: row.id }
}

// A thing was answered on Home: its row stays, with what became of it, and the next that waits opens in its place, which is the answer:
// the next one in the list, else the first, also of those behind "more". With none left it stays open itself beside the list, and a
// phone goes back to that. Nothing of this where another thing was opened meanwhile.
const answeredHome = (pressed) => {
  staysHome(pressed)
  if (!pressed.open) return
  const L = homeRows(),
    rows = folded(L),
    at = rows.findIndex((x) => x.id === pressed.row.id),
    next = rows.slice(at + 1).find((x) => x.waits) || rows.find((x) => x.waits) || L.find((x) => x.waits)
  if (next && !rows.includes(next)) S.more['rest ' + next.goal] = true
  S.at = { kind: 'row', key: (next || pressed.row).id }
  if (!wide()) moveTo(next ? homeTo(next) : '#home')
  else if (openedHome()) moveTo('#home')
  return next || {}
}

// Whose it is, its whole name, as HTML, and when it began: what stands above the text of the pane.
const paneHead = (who, name, when) =>
  `${who ? `<p class="who d">${who}</p>` : ''}<h2>${name}</h2>${when ? `<p class="d">${e(when)}</p>` : ''}`

const leadsTo = (href, words, want) => `<p class="gap"><a href="${e(href)}"${want ? ` data-want="${e(want)}"` : ''}>${words}</a></p>`

// What a row opens: whose it is, its name, when it began, and the rest.
const OPENS = {
  sign: ({ r }) => ['', e(`Sign in ${title(r)}`), gone(r), accHtml(r, 'sign')],
  ask: ({ a }) => askParts(a),
  result: ({ r, t, of }) => [
    `${dot(r.project)}${e(bare(of))}`,
    // The whole of what it is, so that this stands once.
    e(wholeName(r.what)),
    '',
    `<div class="came">${resultSays(r, false)}${leadsTo(topicTo(t), t.note.trim() ? 'Open its report' : 'Open its topic', r.id && 'result-' + resultKey(r))}${resultButtons(r)}${
      asksNowUse(r)
        ? dimGap(
            r.unusedFrom
              ? `Without an answer it counts as not used on ${dm(r.unusedFrom, 'long')}.`
              : 'It is not known when it was done, so it waits until you answer.',
          )
        : ''
    }</div>`,
  ],
  direction: ({ x }) => [
    whose(x.project),
    e(bare(x.title)),
    x.state === 'proposed' ? '' : stateSays(x),
    `<div class="came">${x.goal ? `<p>${asText(x.goal)}</p>` : ''}${leadsTo(x.to, 'Open the goal')}${directionButtons(x)}</div>`,
  ],
}
const opensTo = (x) => OPENS[x.kind === 'built' ? 'result' : x.kind](x),
  dimGap = (t) => `<p class="d gap">${t}</p>`

const paneHtml = (at) => {
  if (!at) return ''
  if (!at.row) return accHtml(at.key, 'acc')
  const [who, name, when, html] = opensTo(at.row)
  return paneHead(who, name, when) + html
}

// The list: what is wrong, then the rows, with `at` marked.
const homeList = (L, at) =>
  wrong() +
  folded(L)
    .map((x) => homeRow(x, at))
    .join('')

// On a phone the list, and each thing of it, is a page; in the wide layout what was chosen stands beside the list.
const home = () => {
  const L = homeRows(),
    one = !wide() && openHome(L)
  if (one) {
    const [who, name, when, html] = opensTo(one)
    return `${backTo({ to: '#home', title: 'Home' })}<h1>${name}</h1><div class="cols home">${lane(
      'lane-' + one.id,
      'What was chosen',
      `${who || when ? `<div>${who ? `<p class="who d">${who}</p>` : ''}${dim(when)}</div>` : ''}${html}`,
      ' pane',
    )}</div>`
  }
  const now = wide() ? atNow(L) : undefined,
    list = homeList(L, now),
    // With nothing in the list nothing is opened beside it either: in the wide layout the Accounts stand at the top then.
    at = list ? now : undefined,
    top = `<h1>${waits(L)}</h1><div class="cols home${wide() && !list ? ' idle' : ''}">${lane('lane-list', 'What waits for you', list)}`,
    last = lane('lane-system', 'Quota and release', quota(at))
  return `${top}${wide() ? lane('lane-' + (at ? at.key : 'none'), 'What was chosen', paneHtml(at), ' pane') : ''}${last}</div>`
}
