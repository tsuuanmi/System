// The parts of System that Home shows, each by its address "#home?part=<key>": beside the list, or on a phone in a dialog.

// A Schedule that cannot run, has troubles or whose last question failed.
const troubled = () => plans().filter((s) => s.reason || s.troubles.length || s.last === 'failed'),
  stalled = () => D.tasks.filter((t) => t.column === 'stalled')

const unreadHtml = () =>
  `<p class="d">${looks().length > 1 ? 'More may need a look' : 'It is not known whether System is well'}.</p>${newer(Object.keys(OPS))}${D.unknown.map((x) => `<p class="bad">${e(line0(x))}</p>`).join('')}${gaps()
    .map((x) => `<p class="bad">Not read: ${e(x)}.</p>`)
    .join(
      '',
    )}${D.namesFailed ? `<p class="bad">The names could not be read: ${e(D.namesFailed)}.</p>` : ''}${D.approve?.trouble ? `<p class="bad">${e(D.approve.trouble)}</p>` : ''}`

// How many pull requests are open: with "+" where there may be more, and not known where none was read.
const openPulls = () => {
  const { count, atLeast, repositories } = D.pullsLeft,
    all = D.pulls.length + count
  return atLeast || repositories || D.pullsUnknown ? (all ? all + '+' : 'not known') : all
}

// How many of them have failing checks, in words: with "+" where one that was not read may too, and nothing where none is known to.
const failing = () => {
  const c = D.pulls.filter((p) => p.checks === 'failing').length,
    all = openPulls()
  return c ? `${c}${all === D.pulls.length ? '' : '+'} of ${all} failed` : ''
}

const pullsHtml = () => {
  const name = naming(D.pulls.map((p) => p.title))
  return (
    (D.pulls.length
      ? box(
          D.pulls
            .map((p) => {
              const f = fateAt(p),
                why = f && fateWhy(f)
              return `<div class="li"><div>${pr(p)} <span${tip(p.title)}>${e(name(p.title))}</span>${why ? `<br><span class="${wrong(f) ? 'bad' : 'd'}">${e(why)}</span>` : ''}</div><span class="${p.checks === 'failing' ? 'bad' : 'd'}">${p.draft ? 'Draft, ' : ''}${e(CI[p.checks] || p.checks)}${p.checks === 'passed' && !p.busy && !f ? ', waits for its merge' : ''}</span>${review(p, 'h')}</div>`
            })
            .join(''),
        )
      : openPulls() === 0
        ? none('None.')
        : '') +
    pullsLeft() +
    byNumber()
  )
}

const pullsLeft = () => {
  const { count: c, atLeast, repositories: r } = D.pullsLeft,
    say = (t) => `<p class="d gap">${t}</p>`
  return (
    (c
      ? say(`${atLeast ? 'At least ' : ''}${c} more open pull requests not shown.`)
      : atLeast && !r
        ? say('More open pull requests are not shown.')
        : '') +
    (r ? say(`The open pull requests of ${r} more ${r === 1 ? 'repository' : 'repositories'} are not shown.`) : '') +
    (D.pullsUnknown
      ? say(`The open pull requests of ${D.pullsUnknown} ${D.pullsUnknown === 1 ? 'repository' : 'repositories'} are not known.`)
      : '')
  )
}

// A number reaches an open pull request that the list left out, where the page may approve in its repository.
const byNumber = () => {
  const at = D.approve?.repository.toLowerCase(),
    is = (x) => x.toLowerCase() === at,
    { cut, listed, repositories } = D.pullsLeft
  return at && (cut.some(is) || (repositories && !listed.some(is)))
    ? `<p class="field"><label for="num">Review a pull request of ${e(D.approve.repository)} by its number</label></p><p class="row"><input id="num" inputmode="numeric" autocomplete="off" value="${e(S.num)}"><button id="bynum" data-bynum="1">Review</button></p><p id="numwhy" class="bad" role="alert">${e(S.numWhy)}</p>`
    : ''
}

const hostHtml = () =>
  `<div class="wrap">${D.host.ready ? 'Ready' : '<span class="bad">Not ready</span>'}, release ${e(D.host.release)}${D.host.problems.map((x) => `<br><span class="bad">${e(times(x))}</span>`).join('')}</div>${changelog()}`

const worksHtml = () =>
  `<p class="d">Since ${till(D.ended.since)}: ${D.ended.succeeded} succeeded, ${D.ended.failed} failed, ${D.ended.notPublished} not published.</p>${counts()}<div id="col-failed">${failures()}</div><h3 class="gap">Most common reasons</h3>${D.ended.reasons.length ? box(D.ended.reasons.map((f) => `<div class="li"><div class="d">${e(f.reason)}${f.full ? fold(`reason ${f.full}`, 'The whole reason', `<div class="note">${e(f.full)}</div>`) : ''}</div><span class="tag">${n(f.count, 'time')}</span></div>`).join('')) : none(D.ended.failed || D.ended.notPublished ? 'No reason came twice.' : 'None.')}`

const stalledHtml = () => {
  const L = stalled(),
    name = naming(L.map((t) => t.title))
  return `<p class="d">Nobody works on ${L.length === 1 ? 'it' : 'them'}.</p>${L.map((t) => `<a class="it"${tip(t.title)} id="stalled-${e(t.project)}-${e(t.id)}" href="${to0(t)}">${dot(t.project)}<span class="t">${e(name(t.title))}</span>${t.works?.[0]?.at ? ` <span class="st">${ago(t.works[0].at)} ago</span>` : ''}</a>`).join('')}`
}

const schedulesHtml = () =>
  (wide() ? '' : saidHere()) +
  troubled()
    .map(
      (s) =>
        `<button class="acc" id="trouble-${e(s.name)}" data-sch="${e(s.name)}"><span>${dot(s.project)}${e(s.name)}<br><span class="bad">${e(trouble(s))}</span>${ahead(s) ? `<br><span class="d">next ${again(s.nextAt)}</span>` : ''}</span></button>`,
    )
    .join('')

const period = () => lasts(new Date(D.at) - new Date(D.ended.since)).replace(/ h$/, ' hours')

// Each part: its name, what it holds, and for one that is not always there whether it is.
const PARTS = {
  host: [() => 'Host', hostHtml],
  failed: [() => `Works of ${period()}`, worksHtml],
  pulls: [() => 'Open pull requests', pullsHtml],
  stalled: [() => 'Stalled tasks', stalledHtml, () => stalled().length],
  schedules: [() => 'Schedules in trouble', schedulesHtml, () => troubled().length],
  found: [() => 'Faults in System', faults, () => faultRows().length],
  unread: [() => 'Not read', unreadHtml, () => unreadParts().length],
}

// The part that the address names, and whether it is there.
const partNamed = () => /^#home\?part=(\w+)$/.exec(location.hash)?.[1],
  partIs = (k) => {
    const p = own(PARTS, k)
    return !!p && (!p[2] || p[2]() > 0)
  },
  partHtml = (k) => `<h2>${PARTS[k][0]()}</h2><section class="in" id="${k}-in">${PARTS[k][1]()}</section>`

// On a phone the dialog follows the address, as that of a task does. One opened over a part, such as that of a failed Work, stays.
// `inPiece` is what opened that in the part.
let shownPiece, pieceHtml, inPiece
const syncPart = () => {
  const k = !wide() && D?.at && partNamed()
  if (!k) {
    if (shownPiece && $('dlg').open) $('dlg').close()
    shownPiece = undefined
    return
  }
  if ($('dlg').open && !shownPiece) return
  const h = partHtml(k)
  if (!$('dlg').open || shownPiece !== k) {
    const back = inPiece
    show(h)
    shownPiece = k
    // The way back is to what was pressed in the part.
    if (back) document.querySelector(back)?.focus?.()
    inPiece = undefined
  } else if (h !== pieceHtml) rewrite(h)
  pieceHtml = h
}
