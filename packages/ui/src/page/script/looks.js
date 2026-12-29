// The first of its limit resets to expire within 48 hours.
const expiring = (a) =>
  unexpired(a)
    .map((r) => r.until)
    .filter((t) => t && new Date(t) - clock() <= 1728e5)
    .sort((a, b) => new Date(a) - new Date(b))[0]

// A view this old tells how System was, not how it is. `agedAs` is what the page last drew.
let agedAs = false
const late = () => clock() - new Date(D.at) > 6e5

// What was not read and may hide something that needs a look. The part "Not read" shows the lines of `D.unknown` and what an older Host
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

// What needs a look, a row for each kind: its key, the part of System that shows it, a name and how many. No two say the same.
const looks = () => {
  const { open } = D.failures,
    problems = D.host.problems.length,
    many = [
      ['stalled', 'stalled', 'Stalled tasks', stalled().length],
      ['failed', 'failed', 'Failed Works', open && open + (leastFailed() ? '+' : '')],
      ['unsent', 'failed', 'Not published', unsent()],
      ['schedules', 'schedules', 'Schedules in trouble', troubled().length],
      ['found', 'found', 'Faults in System', faultRows().length],
      ['unread', 'unread', 'Not read', unreadParts().length],
    ].filter((x) => x[3])
  return problems || !D.host.ready
    ? [['problems', 'host', D.host.ready ? 'Host problems' : 'Host not ready', problems || ''], ...many]
    : many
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
