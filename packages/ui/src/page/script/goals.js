// The goals, each a direction of research with its Topics and its tasks: the list, and what is opened from it.

const newest = (a, b) => !a.id - !b.id || b.at - a.at || a.title.localeCompare(b.title)

// The groups of the list. A Topic or a task of no goal, or of one that is not there or not shown, stands under its Project, and apart from
// these where its goal may be one that was not read. Without the goals all stand by Project alone.
const OPEN = { approved: 'Open', proposed: 'Proposed', paused: 'Paused', unknown: 'State not known' },
  NONE = 'Without a goal',
  UNSURE = 'Goal not known',
  groups = () => [...Object.values(OPEN), D.learning ? NONE : 'Projects', UNSURE]

// The places of the list, in its order, each with its Topics (`topics`) and its tasks. A Topic is of the goal that its outline names, else of one that takes
// it over, of two the one that comes first in `RANK`.
const RANK = ['approved', 'unknown', 'proposed', 'paused'],
  GOALS = 'research/directions'
const places = () => {
  const every = studied().directions.map((d) => {
      const key = `${d.project}/${d.direction}`
      return {
        ...d,
        key,
        names: d.topics,
        topics: [],
        tasks: [],
        group: OPEN[d.state],
        row: 'direction-' + key,
        to: `#goals?direction=${encodeURIComponent(d.project)}/${encodeURIComponent(d.direction)}`,
      }
    }),
    by = new Map(every.map((d) => [d.key, d])),
    lists = new Map(),
    trees = forest(),
    // A question that is asked now stands at its Topic.
    asks = new Set(asksNow(trees.flatMap(([, L]) => L)).map((q) => q.work)),
    others = new Map(),
    // The goal of a Topic, also one that is not shown: its name goes with the Topic.
    goalOf = (t) => {
      const d = by.get(`${t.project}/${t.outline?.direction}`) || lists.get(t.key)
      t.goal = d?.title
      return d
    },
    put = (d, sure, kind, x) => {
      if (d && mine(d)) return d[kind].push(x)
      if (!mine(x)) return
      const k = `${sure || !D.learning ? 'other' : 'unknown'}-${x.project}`,
        group = !D.learning ? 'Projects' : sure ? NONE : UNSURE
      if (!others.has(k))
        others.set(k, {
          project: x.project,
          key: x.project,
          group,
          title: D.learning ? group : x.project || 'No project',
          topics: [],
          tasks: [],
          row: k,
          to: `#goals?${k.split('-')[0]}=${encodeURIComponent(x.project)}`,
        })
      others.get(k)[kind].push(x)
    }
  for (const d of [...every].sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state)))
    for (const k of d.names) if (!lists.has(k)) lists.set(k, d)
  for (const t of trees.flatMap(([, L]) => L)) put(goalOf(t), !unlined(t) && !unstudied(t.project, GOALS), 'topics', t)
  for (const t of D.tasks.filter((t) => !asks.has(t.id))) {
    const [project, id] = (t.goal || '').split('/')
    put(by.get(t.goal), t.works && !(t.goal && unstudied(project, GOALS, id)), 'tasks', t)
  }
  const L = [...every.filter(mine), ...others.values()],
    at = (x) => groups().indexOf(x.group)
  for (const x of L) x.topics.sort(newest)
  return L.sort((a, b) => at(a) - at(b) || !a.project - !b.project || order(a.project, b.project) || order(a.title, b.title))
}

// What the address names of these places: a Topic or a task with the place that has it, or a place alone. A task that is not there is named
// too while it may be in a list that was not read.
const PLACE = /^#goals\?(direction|other|unknown)=([^/&]*)(?:\/([^&]*))?$/
const openIn = (L, hash = location.hash) => {
  const t = topicOf(
      L.flatMap((x) => x.topics),
      hash,
    ),
    named = named0(hash),
    [, kind, project, id] = PLACE.exec(hash) || []
  if (t) return { t, x: L.find((x) => x.topics.includes(t)) }
  if (named) {
    const task = taskAt(...named),
      x = L.find((x) => x.tasks.includes(task))
    return x || (task ? mine(task) : mayBeTask(...named)) ? { task: named, x } : {}
  }
  try {
    const row = kind && `${kind}-${decodeURIComponent(project)}${kind === 'direction' ? '/' + decodeURIComponent(id ?? '') : ''}`
    return { x: L.find((x) => x.row === row) }
  } catch {
    return {}
  }
}

// Whether a Topic may be missing among these: one whose outline was not read may be of a goal, and one of which nothing was read
// is in no place.
const lacks = (x) => {
  let all
  const known = (project, id) =>
      (all ??= x.direction ? x.topics : forest().flatMap(([, L]) => L)).some((t) => t.key === `${project}/${id}`),
    { refused, more } = studied(),
    may = (f) =>
      !f.project ||
      (f.project === x.project &&
        (['learning', 'research', OUTLINES].includes(f.file) ||
          (f.file.startsWith(OUTLINES + '/') && !known(f.project, f.file.slice(OUTLINES.length + 1, -4))) ||
          (!x.direction && !f.file.includes('/') && !known(f.project, f.file.slice(0, -4)))))
  return (
    !!x.left ||
    refused.some(may) ||
    more.some((f) => f.project === x.project && f.part === OUTLINES) ||
    (!x.direction && ((D.learning?.refused || []).some(may) || (D.learning?.more || []).some((f) => f.project === x.project)))
  )
}

// The questions that wait on a task of a place, and the one fact of its row: what waits, runs or came today, and without a goal how many there are.
const asksOf = (x) => D.asked.filter((a) => x.tasks.some((t) => asksOn(a, t))),
  placeFact = (x) => {
    const count = (c, more, word) => (c ? (more ? `${c}+ ${word}s` : n(c, word)) : more && word + 's not known')
    if (!x.direction)
      return [
        count(x.tasks.length, x.group !== NONE && own(D.tasksLeft, x.project), 'task'),
        count(x.topics.length, !!x.topics.length && lacks(x), 'topic'),
      ]
        .filter(Boolean)
        .join(', ')
    const runs = x.tasks.filter(stepOf).length
    return waitSays(waitingOf(x.topics) + asksOf(x).length) || (runs ? runs + ' running' : x.topics.some(isNew) ? 'New today' : '')
  },
  placeRow = (x, now) => linkRow(x.row, x.to, x.project, x.direction ? x.title : x.project || 'No project', ['', placeFact(x)], now)

// The files that are not used and that no row of a Topic stands for, as far as `is` holds for them, of the outlines also the others where `all`.
const unreadIn = (L, is, all) => {
  const topics = L.flatMap((x) => x.topics)
  return (
    leftOut((x) => is(x) && !topics.some((t) => isOf(t, x))) +
    leftOut((x) => is(x) && (all || !topics.some((t) => x.file === `${OUTLINES}/${t.id}.yml` && t.project === x.project)), studied())
  )
}

// Why a task may be missing, of every place.
const unlisted = () =>
    (D.listsLeft ? dim(`The task lists of ${n(D.listsLeft, 'more Project')} are not shown.`) : '') +
    (D.listsUnknown ? bad('The task lists are not known.') : '') +
    left(),
  // The Projects of which only `status` gave tasks, so that it is not known which goal these are for.
  halfRead = () => [...new Set([...D.tasks.filter((t) => !t.works).map((t) => t.project), ...Object.keys(D.tasksLeft)])].sort(order),
  unread1 = (x) =>
    halfRead()
      .filter((p) => x.direction || p === x.project)
      .map((p) => dim(`The task list of ${p} was not read whole, so a task may be missing here.`))
      .join('') + unlisted(),
  shownOf = (of) => Object.entries(of || {}).reduce((s, [project, c]) => s + (mine({ project }) ? c : 0), 0)

// The list.
const goalList = (L, now) => {
  const early = shownOf(D.doneEarlier)
  return `${said()}${newButton()}${groups()
    .map((name) => {
      const open = name === OPEN.approved,
        rows =
          (open ? startingRows() : '') +
          L.filter((x) => x.group === name)
            .map((x) => placeRow(x, x === now))
            .join('')
      return rows || (open && D.learning)
        ? `<section><h2>${name}</h2>${rows || none(studied().refused.some(mayGoal) || studied().more.some(mayGoal) ? 'Not known.' : 'No open goal.')}</section>`
        : ''
    })
    .join(
      '',
    )}<div class="gap">${D.learning ? '' : dim('The goals are not known: this page does not read them.')}${unreadIn(L, (x) => !x.project || mine(x))}${more(
    shownOf(D.tasksLeft),
    'tasks',
  )}${early ? dim(`${n(early, 'older task')} ${early === 1 ? 'is' : 'are'} not shown.`) : ''}${unlisted()}${untold()}</div>`
}
// Whether a goal that is shown may be in a file that was not read.
const mayGoal = (x) => !x.project || (mine(x) && ('research' === x.file || (x.part ?? x.file).startsWith(GOALS)))

// What stands under the title of a goal, `h` the level of a heading there, or of what has none.
const placeHtml = (L, x, h) => {
  const answers =
      asksOf(x)
        .map((a) => askRow(a))
        .join('') + forYou(x.topics),
    topics = x.topics.map(topicRow).join(''),
    tasks = taskRows(x),
    unread =
      (x.left
        ? bad(`${n(x.left, 'topic')} ${x.left === 1 ? 'is left out: its ID is not plain.' : 'are left out: their IDs are not plain.'}`)
        : '') + unreadIn(L, (f) => f.project === x.project, true),
    unseen = unread1(x),
    feedback = x.direction ? feedbackHtml('direction', x, x.feedback) : '',
    says = {
      approved: x.approved ? 'approved ' + dayOf(x.approved) : 'approved',
      proposed: 'proposed',
      paused: 'paused',
      unknown: 'state not known',
    }[x.state]
  return `${!x.direction && x.title === x.project ? '' : `<p class="d">${dots([whose(x.project, 'No project'), says])}</p>`}${x.goal ? `<p class="d">${asText(x.goal)}</p>` : ''}${x.direction ? directionButtons(x) : ''}${
    answers && headedBy(h, 'For you', answers)
  }<div class="pair">${headedBy(h, 'Research', (topics || none(lacks(x) || !D.learning || D.schedulesUnknown || noAnswers() ? 'Not known.' : 'No topic yet.')) + unread)}${headedBy(
    h,
    'Tasks',
    (tasks || none(unseen || own(D.tasksLeft, x.project) ? 'Not known.' : 'No task yet.')) + unseen,
  )}</div>${feedback && headedBy(h, 'Feedback', feedback)}`
}

// The way back to what something was opened from, above a page or in a pane.
const backTo = ({ to, title } = { to: '#goals', title: 'Goals' }, look = 'back') =>
  `<p class="${look}"><a class="rep" href="${e(to)}">${svg('back')}${e(brief(title))}</a></p>`

// On a phone the list, a goal, a report and a task are each a page; in the wide layout a goal or a task stands beside the list, without one that
// is chosen the first, which stays while it is there.
const goals = () => {
  const L = places(),
    { t, task, x } = openIn(L),
    at = x || (task || !wide() ? undefined : L.find((x) => x.row === S.goal) || L[0])
  S.goal = at?.row
  if (t) return topicPage(t, x)
  const X = task && stand(...task)
  if (!wide()) {
    if (X) {
      const [name, html] = taskHtml(X)
      // Its headings stand one level higher than beside the list.
      return `${backTo(x)}<h1>${name}</h1><div class="cols">${lane(
        'lane-' + taskId(X),
        'The chosen task',
        html.replace(/(<\/?h)([3-6])\b/g, (_, h, level) => h + (level - 1)),
      )}</div>`
    }
    if (x)
      return `${backTo()}<h1>${e(x.title)}</h1><div class="cols">${lane('lane-' + x.row, x.title, `<div class="behind">${placeHtml(L, x, 'h2')}</div>${untold()}`)}</div>`
  }
  const head = (name) => `<h2 id="mid" tabindex="-1">${name}</h2>`,
    pane = () => {
      if (!X) return lane('lane-' + at.row, at.title, `<div class="behind">${head(e(at.title))}${placeHtml(L, at, 'h3')}</div>`, ' pane')
      const [name, html] = taskHtml(X)
      return lane('lane-' + taskId(X), 'The chosen task', backTo(x, 'way') + head(name) + html, ' pane')
    }
  return `<h1>Goals</h1><div class="cols${X || at ? ' two' : ''}">${lane('lane-goals', 'Goals', goalList(L, at))}${X || at ? pane() : ''}</div>`
}
