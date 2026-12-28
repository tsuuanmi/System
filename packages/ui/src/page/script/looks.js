// The first of its limit resets to expire within 48 hours.
const expiring = (a) =>
  unexpired(a)
    .map((r) => r.until)
    .filter((t) => t && new Date(t) - clock() <= 1728e5)
    .sort((a, b) => new Date(a) - new Date(b))[0]

// A view this old tells how System was, not how it is. `agedAs` is what the page last drew.
let agedAs = false
const late = () => clock() - new Date(D.at) > 6e5

// What was not read and may hide something that needs a look. The page System shows the lines of `D.unknown` and what an older Host
// lacks in their own words, so `gaps` holds only the rest.
const gaps = () => {
  const { open: o, left, unsure, rows } = D.failures,
    cut = Object.values(D.tasksLeft).reduce((a, b) => a + b, 0),
    state = D.tasks.filter((t) => t.column === 'unknown').length
  return [
    D.error && !late() && `What changed since ${till(D.at)}`,
    D.settings?.failed && 'The settings of the Schedules',
    D.listsLeft && `The task lists of ${n(D.listsLeft, 'more Project')}`,
    D.askedLeft && `The notes of ${n(D.askedLeft, 'more Project')}`,
    D.askedMore?.length && `Some of the notes of ${D.askedMore.join(', ')}, which hold more than is shown`,
    D.signedOutLeft && n(D.signedOutLeft, 'more sign-in'),
    cut && `${n(cut, 'task')} of a list that was cut`,
    state && `The state of ${n(state, 'task')}`,
    o === 0 &&
      ((D.ended.failed && (left.failed || unsure)) || rows.some((b) => b.status === 'failed' && !SETTLED.includes(b.later))) &&
      'What came after some failed Works',
  ].filter(Boolean)
}

const unreadParts = () => [
  ...new Set([
    ...D.unknown.map((x) => cap1(line0(x.replace(/^(work\.show|todo\.list) [^:]*/, '$1')).split(': ')[0])),
    ...(D.namesFailed ? ['The names'] : []),
    ...(D.approve?.trouble ? ['The approvals'] : []),
    ...Object.keys(OPS)
      .filter(lacks)
      .map((o) => cap1(OPS[o])),
    ...gaps(),
  ]),
]

// What needs a look, a row for each kind with where it stands: a page, or with "@" a part of System. Each has its key, that place, its
// sign, a name, what it is about, and when the newest of it began or, for a Schedule, when it asks next.
const looks = () => {
  const T = D.tasks.filter((t) => t.column === 'stalled'),
    st = T.length,
    { open: o, rows } = D.failures,
    L = D.host.problems,
    open = rows.filter((b) => !SETTLED.includes(b.later)),
    np = unsent(),
    held = plans().filter((s) => s.reason || s.troubles.length || s.last === 'failed'),
    since = (L) => {
      const at = L.filter(Boolean).sort().at(-1)
      return at && ago(at) + ' ago'
    },
    of = (rows, name = (b) => b.title || b.id) => rows.map((x) => bare(name(x))),
    fails = open.filter((b) => b.status === 'failed' && !b.unsure),
    sends = open.filter((b) => b.status !== 'failed'),
    next = held
      .map((s) => s.nextAt)
      .filter((t) => t && new Date(t) >= clock())
      .sort()[0]
  return [
    L.length && ['problems', '@host', 'failed', n(L.length, 'Host problem'), L.map(times)],
    st && [
      'stalled',
      'tasks',
      'stalled',
      `${st} stalled, nobody on ${st === 1 ? 'it' : 'them'}`,
      of(T),
      since(T.map((t) => t.works?.[0]?.at)),
    ],
    o && [
      'failed',
      '@failed',
      'failed',
      `${o}${leastFailed() ? '+' : ''} failed Work${o === 1 ? '' : 's'}`,
      of(fails),
      since(fails.map((b) => b.at || b.endedAt)),
    ],
    np && ['unsent', '@failed', 'stalled', `${n(np, 'result')} not published`, of(sends), since(sends.map((b) => b.at || b.endedAt))],
    held.length && [
      'schedules',
      'research',
      'failed',
      `${n(held.length, 'Schedule')} in trouble`,
      of(held, (s) => s.name),
      next && 'next ' + again(next),
    ],
  ].filter(Boolean)
}

// Results that were not published and are not settled, and whether more failed Works may not have succeeded than are known.
const unsent = () =>
    D.failures.left.notPublished +
    D.failures.rows.filter((b) => b.status !== 'failed' && !SETTLED.includes(b.later)).reduce((a, b) => a + b.works.length, 0),
  leastFailed = () => D.failures.left.failed || D.failures.unsure

// The same two in whole sentences, for the part that lists them.
const counts = () => {
  const { open: o, all } = D.failures,
    np = unsent()
  return [
    o && `${leastFailed() ? 'At least ' : ''}${o} of ${n(all, 'failed Work')} ${o === 1 ? 'has' : 'have'} not succeeded since.`,
    np && `${n(np, 'result')} not published.`,
  ]
    .filter(Boolean)
    .map(dim)
    .join('')
}

// A row of such a thing: one link, whose sign a screen reader has as a word.
const lookRow = ([id, to, sign, name, about = [], at]) =>
  `<a class="it look ${sign}${at ? ' now' : ''}" id="look-${id}" ${to[0] === '@' ? `href="#system" data-to="${to.slice(1)}"` : `href="#${to}"`}>${svg(sign)}<span><span class="rw">${sign === 'failed' ? 'Trouble' : 'To check'}: </span><span class="t">${e(name)}</span>${about.length ? ` <span class="d">${e(short(about.join(', '), 60))}</span>` : ''}</span>${at ? ` <span class="st">${e(at)}</span>` : ''}${svg('go')}</a>`

// The part of System that the wide layout shows: of those opened and still there the last, or else the pull requests.
const shownPart = () => S.parts.filter((k) => k !== 'unread' || unreadParts().length).pop() ?? 'pulls',
  // Whether a part is open in the window as it is; and to open one, which in the wide layout closes the one that is shown.
  isOpen = (k) => (wide() ? k === shownPart() : S.parts.includes(k)),
  openPart = (k) => {
    const gone = wide() && shownPart()
    S.parts = [...S.parts.filter((x) => x !== k && x !== gone), k]
  }

// A row that opens a part of System, with its number at the right, and that part. What is open stays so over a read.
const part = (id, icon, name, value, h, bad) => {
  const open = isOpen(id)
  return [
    `<h2 class="part"><button class="it now ${icon}" id="${id}" data-part="${id}" aria-expanded="${open}" aria-controls="${id}-in">${svg(icon)}<span class="t">${name}</span> <span class="st${bad ? ' bad' : ''}">${e(value)}</span>${svg('go')}</button></h2>`,
    `<section class="in" id="${id}-in"${open ? '' : ' hidden'}>${h}</section>`,
  ]
}

// How System is, in the few words that begin System and that are the sign of Home, and whether they say of trouble.
const well = () => {
  const c = looks().length,
    some = unreadParts().length,
    trouble = late() ? `${ago(D.at)} old, not known now` : D.host.ready ? '' : 'Host not ready'
  return [trouble || (c ? `${c}${some ? '+' : ''} to check` : some ? n(some, 'part') + ' not read' : ''), !!trouble]
}

const sign = () => {
  const [says, trouble] = well()
  return `<p class="sign"><a id="how" class="${trouble ? 'bad' : 'd'}" href="#system"><i class="dot${says ? '' : ' ok'}"></i>${says || 'System is well'}${svg('go')}</a></p>`
}
