// The page Work: its two parts, the tasks and the research, and what is opened from there.

const newest = (a, b) => !a.id - !b.id || b.at - a.at || a.title.localeCompare(b.title)

// The goals that are shown, the paused ones last, each with the Topics that are of it: a Topic is of the goal that its outline names, else of one
// that lists it, of two the one that comes first in `RANK`. The other Topics are `loose`, apart from these where their goal may be one that was not read.
const RANK = ['approved', 'unknown', 'proposed', 'paused'],
  GOALS = 'research/directions'
const places = () => {
  const every = studied()
      .directions.map((d) => {
        const key = `${d.project}/${d.direction}`
        return {
          ...d,
          key,
          names: d.topics,
          topics: [],
          row: 'direction-' + key,
          to: `#goals?direction=${encodeURIComponent(d.project)}/${encodeURIComponent(d.direction)}`,
        }
      })
      .sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || order(a.project, b.project) || order(a.title, b.title)),
    by = new Map(every.map((d) => [d.key, d])),
    lists = new Map(),
    loose = { other: [], unknown: [] }
  for (const d of every) for (const k of d.names) if (!lists.has(k)) lists.set(k, d)
  for (const t of forest().flatMap(([, L]) => L)) {
    const d = by.get(`${t.project}/${t.outline?.direction}`) || lists.get(t.key)
    // Its name goes with the Topic, also where the goal is not shown.
    t.goal = d?.title
    if (d && mine(d)) d.topics.push(t)
    else if (mine(t)) loose[d || (D.learning && !unlined(t) && !unstudied(t.project, GOALS)) ? 'other' : 'unknown'].push(t)
  }
  for (const d of every) d.topics.sort(newest)
  return { every, goals: every.filter(mine), loose }
}

// What the address names on this page: a Topic `t`, a task, a goal `x`, a list of tasks, or the other Topics, as `rest`; an address can name a
// Project of these. A task that is not there is named too while it may be in a list that was not read.
const OTHER = '#goals?other',
  PLACE = /^#goals\?(direction|other|unknown)(?:=([^/&]*)(?:\/([^&]*))?)?$/
const openIn = ({ goals, loose }, hash = location.hash) => {
  const t = topicOf([...goals.flatMap((x) => x.topics), ...othersOf(loose)], hash),
    named = named0(hash),
    list = listAt(hash),
    [, kind, ...of] = PLACE.exec(hash) || []
  if (t) return { t }
  if (list) return { list }
  if (named) {
    const task = taskAt(...named)
    return (task ? mine(task) : mayBeTask(...named)) ? { task: named } : {}
  }
  try {
    const [project, id] = of.map((x) => decodeURIComponent(x ?? ''))
    if (kind === 'direction') return { x: goals.find((x) => x.project === project && x.direction === id) }
    return { rest: !!kind && othersOf(loose).some((one) => of[0] === undefined || one.project === project) }
  } catch {
    return {}
  }
}
const othersOf = (loose) => [...loose.other, ...loose.unknown]

// Whether the file of an outline or of a report that was not read is that of none of these Topics, so that one may be missing.
const lacksOne = (f, topics) =>
    !/^research\/(directions|inbox|outcomes)/.test(f.part ?? f.file ?? '') &&
    !topics.some((t) => isOf(t, f) || (f.project === t.project && f.file === `${OUTLINES}/${t.id}.yml`)),
  lacks = (x) =>
    !!x.left || [...studied().refused, ...studied().more].some((f) => (!f.project || f.project === x.project) && lacksOne(f, x.topics))

// The files that are not used and that no row of these Topics stands for, as far as `is` holds for them, of the outlines also the others where `all`.
const unreadIn = (topics, is, all) =>
  leftOut((x) => is(x) && !topics.some((t) => isOf(t, x))) +
  leftOut((x) => is(x) && (all || !topics.some((t) => x.file === `${OUTLINES}/${t.id}.yml` && t.project === x.project)), studied())

// Why a task may be missing.
const unlisted = () =>
    (D.listsLeft ? dim(`The task lists of ${n(D.listsLeft, 'more Project')} are not shown.`) : '') +
    (D.listsUnknown ? bad('The task lists are not known.') : '') +
    left(),
  // And from a goal too: of a Project of which only `status` gave tasks it is not known which goal these are for.
  goalless = () =>
    [...new Set([...D.tasks.filter((t) => !t.works).map((t) => t.project), ...Object.keys(D.tasksLeft)])]
      .sort(order)
      .map((p) => dim(`The task list of ${p} was not read whole, so a task may be missing here.`))
      .join('') + unlisted(),
  // Of these lines on what was not read those that `said` does not have, so that each stands once.
  notIn = (lines, said) => lines.replace(/<p\b[^>]*>.*?<\/p>/gs, (one) => (said.includes(one) ? '' : one)),
  shownOf = (of) => Object.entries(of || {}).reduce((s, [project, c]) => s + (mine({ project }) ? c : 0), 0),
  // Whether a goal that is shown may be in a file that was not read.
  mayGoal = (x) => !x.project || (mine(x) && ('research' === x.file || (x.part ?? x.file).startsWith(GOALS)))

const leftSays = (x) =>
  x.left
    ? bad(`${n(x.left, 'topic')} ${x.left === 1 ? 'is left out: its ID is not plain.' : 'are left out: their IDs are not plain.'}`)
    : ''
// Whether a Topic that is shown nowhere may be in a file that was not read.
const lacksAny = (all) => {
  const { refused, more } = studied()
  return [...(D.learning?.refused || []), ...(D.learning?.more || []), ...refused, ...more].some(
    (f) => (!f.project || mine(f)) && lacksOne(f, all),
  )
}
const WORD = { proposed: 'Proposed', unknown: 'State not known' }
// The part Research: a row for each goal with how far it is, and one for the Topics of no goal. `row` is the ID of the row of what is open.
const researchPart = ({ goals, loose }, row) => {
  const others = othersOf(loose),
    less = lacksAny([...goals.flatMap((x) => x.topics), ...others]),
    word = (x) => {
      const unsure = lacks(x) || x.topics.some(unlined)
      return stageOf(x.topics, x.state === 'paused', unsure) ?? ['', WORD[x.state] ?? (unsure ? 'Not known' : 'No points yet')]
    },
    unsure = !D.learning || less || others.some(unlined)
  return `<section id="research"><h2>Research</h2>${newButton()}${startingRows()}${
    // What the opened goal says beside the list is not said here too.
    goals.map((x) => linkRow(x.row, x.to, x.project, x.title, word(x), x.row === row) + (x.row === row ? '' : leftSays(x))).join('') ||
    (D.learning ? none([...studied().refused, ...studied().more].some(mayGoal) ? 'Goals not known.' : 'No goal yet.') : '')
  }${
    others.length
      ? linkRow(
          'topics-other',
          OTHER,
          '',
          'Other topics',
          stageOf(others, false, unsure) ?? ['', unsure ? 'Not known' : 'No points yet'],
          'topics-other' === row,
        )
      : ''
  }</section>`
}

const workList = (all, row, told = '') => {
  const topics = [...all.goals.flatMap((x) => x.topics), ...othersOf(all.loose)]
  return `${notIn(said(), told)}${tasksPart(all.every, row, told)}${researchPart(all, row)}<div class="gap">${notIn(
    `${D.learning ? '' : dim('The goals are not known: this page does not read them.')}${unreadIn(topics, (x) => !x.project || mine(x))}${untold()}`,
    told,
  )}</div>`
}

// The Topics of no goal, and below them those of which that is not known.
const othersHtml = ({ goals, loose: { other, unknown } }) =>
  other.map((t) => topicRow(t)).join('') +
  (unknown.length ? headedBy(wide() ? 'h3' : 'h2', 'Goal not known', unknown.map((t) => topicRow(t)).join('')) : '') +
  (lacksAny([...goals.flatMap((x) => x.topics), ...other, ...unknown]) ? dim('More topics may be in files that were not read.') : '')

// An opened goal: its Project and state, its purpose and the one press on it, then how far its research is, what came of it, its tasks, its Topics and what it was told. What
// was not read is no 0, and a number that may be too low has "+". Nothing else is answered there: what waits stands on Home.
const sumLine = (name, L) => `<p class="gap"><b>${name}:</b> ${L.filter(Boolean).join(', ')}</p>`
const goalHtml = (x) => {
  const less = lacks(x),
    count = (c, more, words, zero) => (c ? `${c}${more ? '+' : ''} ${words}` : more ? `${words} not known` : zero),
    points = x.topics.flatMap((t) => t.outline?.points || []),
    unsure = less || x.topics.some(unlined),
    research = [
      points.length
        ? `${points.filter((p) => p.state === 'answered').length} of ${points.length}${unsure ? '+' : ''} points answered`
        : unsure
          ? 'points not known'
          : 'no points yet',
      count(x.topics.length, less, x.topics.length === 1 && !less ? 'topic' : 'topics', 'no topic yet'),
      count(asksNow(x.topics).length, unheard(), 'asked now', 'none asked now'),
    ],
    came = x.topics.flatMap((t) => t.results),
    lost = less || [x, ...x.topics].some((t) => unstudied(t.project, 'research/outcomes.yml')),
    waits = came.filter(waitsNow).length,
    // The first of them on Home.
    first = waits && homeRows().find((y) => y.goal === x.row && y.waits),
    results = came.length
      ? [
          count(came.length, lost, 'came of it'),
          waits
            ? `<a href="${e(homeTo(first))}">${count(waits, lost, waits === 1 && !lost ? 'waits for you' : 'wait for you')}</a>`
            : count(0, lost, 'waiting for you', 'none waits for you'),
          count(came.filter((r) => r.state === 'used').length, lost, 'used', 'none used'),
        ]
      : [lost ? 'not known' : 'none yet'],
    stands = realTasks()
      .filter((t) => t.goal === x.key)
      .map((t) => standsAt(t)[0]),
    tasks = Object.entries(GROUPS).map(([k, name]) => {
      const c = stands.filter((one) => one === k).length
      return c && `${c} ${name.toLowerCase()}`
    }),
    missing = goalless(),
    // What a session told it, the newest first: there is no field for more.
    told0 = [...(x.feedback || [])]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .map((f) => factRow(asText(f.text), dayOf(f.at)))
      .join(''),
    says = {
      approved: x.approved ? 'approved ' + dayOf(x.approved) : 'approved',
      proposed: 'proposed',
      paused: 'paused',
      unknown: 'state not known',
    }[x.state]
  return `<p class="d">${dots([whose(x.project), says])}</p>${x.goal ? `<p class="gap">${asText(x.goal)}</p>` : ''}${
    x.state === 'proposed' ? leadsTo(homeTo({ id: 'wait-' + x.row }), 'Answer it on Home') : directionButtons(x)
  }<div class="sums">${sumLine('Research', research)}${sumLine('Results', results)}${
    stands.length || missing ? sumLine('Tasks', stands.length ? tasks : ['not known']) : ''
  }</div>${headedBy(wide() ? 'h3' : 'h2', 'Topics', x.topics.map((t) => topicRow(t, x.state === 'paused')).join('') || none(less ? 'Topics not known.' : 'No topic yet.'))}<div class="gap">${leftSays(x)}${unreadIn(x.topics, (f) => f.project === x.project && !(f.part ?? f.file ?? '').startsWith(GOALS), true)}${missing}</div>${told0 && headedBy(wide() ? 'h3' : 'h2', 'Feedback', told0)}`
}

// The way back to what something was opened from, above a page or in a pane.
const backTo = ({ to, title } = { to: '#goals', title: 'Work' }, look = 'back') =>
  `<p class="${look}"><a class="rep" href="${e(to)}">${svg('back')}${e(brief(title))}</a></p>`

// The same with each heading `by` levels lower.
const lowered = (html, by) => html.replace(/(<\/?h)([1-6])\b/g, (_, h, level) => h + (+level + by))

// The ID of the row of the list that what is open belongs to: its own, that of its goal, or that of the list it is in. A Topic that was opened
// from a question that is asked now is open at that row.
const isAskedAt = (t) => asksAlone().some((q) => q.t.key === t.key && askRowId(q) === came),
  rowIn = ({ t, task, x, list, rest }, { goals } = places()) => {
    if (t) return isAskedAt(t) ? came : (goals.find((x) => x.topics.some((one) => one.key === t.key))?.row ?? 'topics-other')
    if (task) {
      const one = taskAt(...task),
        k = one && listWith(one)
      return k ? 'tasks-' + k : taskId({ project: task[0], id: task[1] })
    }
    return x ? x.row : list ? 'tasks-' + list : rest ? 'topics-other' : undefined
  },
  // The goal or the list that holds what is open, which the way back leads to; nothing for what has its own row on the page.
  holderOf = ({ t, task }, row, { goals }) => {
    if (row === 'topics-other') return t && { to: OTHER, title: 'Other topics' }
    const k = task && Object.keys(LISTS).find((k) => row === 'tasks-' + k)
    return k ? { to: listTo(k), title: GROUPS[k] } : t && goals.find((x) => x.row === row)
  },
  // The ID of the row of a Topic or a task in there.
  rowWithin = ({ t, task }) => (t ? 'topic-' + t.key : task && taskId({ project: task[0], id: task[1] }))

// On a phone the list and each thing that opens are a page. In the wide layout what was opened stands beside the list.
const goals = () => {
  const all = places(),
    at = openIn(all),
    { t, task, x, list: k, rest } = at,
    X = task && stand(...task),
    row = rowIn(at, all),
    holder = holderOf(at, row, all),
    // The ID of the lane, its name, its title as HTML and what it holds, with headings below one of level 1, or 2 beside the list; and for a
    // part of a task the way back from it.
    opened = () => {
      if (t) {
        const [id, html] = topicParts(t)
        return [id, t.title, e(t.title), wide() ? lowered(html, 1) : html]
      }
      if (X) {
        const [name, html, back] = taskHtml(X)
        return ['lane-' + taskId(X) + (back ? ` ${X.at} ${X.part}` : ''), 'The chosen task', name, wide() ? html : lowered(html, -1), back]
      }
      if (k) return ['lane-tasks-' + k, GROUPS[k], GROUPS[k], listHtml(all.every, k)]
      if (rest) return ['lane-topics-other', 'Other topics', 'Other topics', othersHtml(all)]
      return x && ['lane-' + x.row, x.title, e(x.title), goalHtml(x)]
    },
    [id, name, title, html, back] = opened() || [],
    up = back || holder
  if (!wide() && id) {
    S.row = row
    return `${backTo(up)}<h1>${title}</h1><div class="cols">${lane(id, name, html)}</div>`
  }
  const list = lane('lane-goals', 'Work', workList(all, row, html))
  // The row of what was just opened comes into view in the list.
  if (row !== S.row) shownRow = row
  S.row = row
  if (!wide()) return `<h1>Work</h1><div class="cols">${list}</div>`
  const way = up || (X && !taskAt(X.project, X.id)) ? backTo(up, 'way') : '',
    pane = id
      ? lane(id, name, `${way}<h2 id="mid" tabindex="-1">${title}</h2>${html}`, ' pane')
      : lane('lane-none', 'What is opened', none('Press a row to open it here.'), ' pane')
  return `<h1>Work</h1><div class="cols two">${list}${pane}</div>`
}
