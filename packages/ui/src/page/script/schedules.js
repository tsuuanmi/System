const trouble = (s) =>
  [s.reason, s.troubles[0] || (s.last === 'failed' && 'The last question failed')].filter(Boolean).map(told).join(' · ')

// Why the Questions of a Topic rest: those of its Schedule `s` were passed over at the last due time. It is no fault.
const restOf = (s, id) =>
    s.held
      ?.find((x) => x.topic === id)
      ?.why.replace(/^(\d+ results?) of its direction (waits?) for the operator's answer$/, '$1 $2 for your answer'),
  // The Questions in their turn without those, which leave their times to the others.
  passing = (s, turn) => {
    if (!s.held || !turn?.questions) return turn
    const times = turn.questions.map((q) => q.at)
    return {
      ...turn,
      questions: turn.questions.map((q) =>
        restOf(s, q.topic ?? s.name) ? { ...q, at: undefined, rests: true } : { ...q, at: times.shift() },
      ),
    }
  }

// The Schedules of the Host and of its settings, of which the settings name the Project.
// What the state file tells of the next time goes with the order of the Questions, and may be newer than what the Host said.
// While the Host does not tell its Schedules no next time is known.
const plans = () => {
  const f = D.settings
  if (!f) return D.schedules
  const by = new Map(f.entries.map((x) => [x.name, x])),
    turns = new Map((f.turns || []).map((x) => [x.name, x])),
    seen = new Set(D.schedules.map((s) => s.name))
  return [
    ...D.schedules.map((s) => {
      const x = by.get(s.name)
      return { ...s, entry: x, project: x?.project ?? s.project }
    }),
    ...f.entries.filter((x) => !seen.has(x.name)).map((x) => ({ name: x.name, project: x.project, entry: x, unread: true, troubles: [] })),
  ].map((s) => {
    const paused = s.entry ? s.entry.paused : s.paused,
      turn = passing(paused ? {} : s, turns.get(s.name))
    // What went wrong before a pause is no trouble of one that is paused.
    const quiet = paused && { held: undefined, reason: undefined, troubles: [], last: s.last === 'failed' ? undefined : s.last }
    return { ...s, ...quiet, turn, paused, nextAt: paused || D.schedulesUnknown ? undefined : (turn?.nextAt ?? s.nextAt) }
  })
}

// When a Schedule asks next, as far as it is still to come.
const ahead = (s) => s.nextAt && new Date(s.nextAt) >= clock(),
  nextSays = (s) =>
    s.paused
      ? 'Paused'
      : s.unread && !D.schedulesUnknown
        ? 'Not read by the Host yet'
        : s.nextAt
          ? (ahead(s) ? 'Next at ' : 'Was due at ') + till(s.nextAt)
          : 'Next time not known'

// Of these Topics the answers that run, the newest first, and the Questions to come, the soonest first.
const asksNow = (L) =>
    L.flatMap((t) => t.answers.filter((r) => r.status === 'running').map((r) => ({ work: r.id, at: r.at, name: r.title || r.id, t }))).sort(
      (a, b) => new Date(b.at) - new Date(a.at),
    ),
  asksNext = (L) =>
    L.flatMap((t) =>
      t.schedules.flatMap((s) =>
        heldBy(t, s, 'questions')
          .filter((q) => comes(s, q))
          .map((q) => ({
            at: q.at,
            name: q.title || `${q.file}: ${q.why}`,
            later: q.i > 0,
            t,
          })),
      ),
    ).sort((a, b) => new Date(a.at) - new Date(b.at))

// Whether a question that is asked now may be missing. `status` names the running Works or says how many it
// left out, so older answers that were not read are no reason.
const unheard = () =>
  noAnswers() || D.runningLeft > 0 || D.running.some((w) => w.workflow === 'research' && !D.results.some((r) => r.id === w.id))

// What is not known of the Questions that a Schedule asks next, of those shown and those that may be of any Project: which they are, or when
// they come. None comes of one that is paused, nor of one whose first Question the Host refuses.
const unplanned = () =>
    plans()
      .filter((s) => !s.paused && (!s.project || mine(s)))
      .map((s) => {
        const L = s.turn?.questions,
          say = (x) => `${s.name}: ${x}`,
          stop = L?.findIndex((q) => q.why && !q.file),
          turns = L && (stop < 0 ? L : L.slice(0, stop)).filter((q) => !q.rests),
          timeless = turns?.filter((q) => !comes(s, q)).length
        return (
          unreadOfTurn(s, say) +
          dim(
            !L || (timeless && timeless === turns.length)
              ? say(nextSays(s))
              : timeless && say(`when ${n(timeless, 'more question')} ${timeless === 1 ? 'comes' : 'come'} is not known.`),
          )
        )
      })
      .join(''),
  // Whether a question to come may be missing.
  unsure = () => !D.settings || !!D.settings.failed || !!D.schedulesUnknown || !!unplanned()

// A question with its hour.
const askLine = (hour, q) => `<p class="hq"><span class="d">${hour}</span><span>${e(bare(q.name))}</span></p>`

// The Topics whose questions rest, each once, with why.
const resting = (L) =>
  L.flatMap((t) => {
    const why = t.schedules.map((s) => restOf(s, t.id)).find(Boolean)
    return why ? dim(`${t.title} rests: ${why}.`) : []
  }).join('')

// Every question that is asked now, and those to come under their days, of level `h`, each with its hour under its Topic; then what is not
// known of them.
const questions = (L, h) => {
  const now = asksNow(L),
    next = asksNext(L),
    day = (q) => dm(q.at),
    today = dm(clock()),
    under = (L, part, hour) => byTopic(L, h, part, (q) => askLine(hour(q), q))
  return `${headedBy(h, 'Being asked now', under(now, 'now', (q) => again(q.at)) || none(unheard() ? 'Not known.' : 'None at this moment.'))}${[
    ...new Set(next.map(day)),
  ]
    .map((d) =>
      headedBy(
        h,
        d === today ? 'Today' : d,
        under(
          next.filter((q) => day(q) === d),
          d,
          (q) => hm(q.at),
        ),
      ),
    )
    .join('')}${dim(next.some((q) => q.later) && 'A question that fails is asked again, and those after it come later.')}${
    unsure()
      ? none(`Which ${next.length ? 'others' : 'questions'} come is not known.`) + unplanned()
      : next.length
        ? ''
        : none('No question is to come.')
  }${resting(L)}`
}

// These questions under their Topics `t`, in the order in which the Topics first come: each once, as a heading below one of
// level `h` that leads to it. `part` is the day or what else they stand under.
const byTopic = (L, h, part, row) =>
  [...new Set(L.map((x) => x.t.key))]
    .map((k) => {
      const of = L.filter((x) => x.t.key === k),
        { t } = of[0]
      return `<${below(h)} class="tp"><a class="near it" id="${e(`of-${part}-${k}`)}" href="${e(topicTo(t))}">${rowDot(t.project)}<span class="t">${e(t.title)}</span></a></${below(h)}><div class="under">${of.map(row).join('')}</div>`
    })
    .join('')

// How many are asked now, else how many are to come, "+" where there may be more.
const asksSay = (L) => {
  const now = asksNow(L).length,
    next = asksNext(L).length
  return now ? `${now}${unheard() ? '+' : ''} now` : next || !unsure() ? `${next}${unsure() ? '+' : ''} to come` : ''
}

// The calendar: the questions of the Topics that are shown.
const shownTopics = () => forest().flatMap(([project, L]) => (mine({ project }) ? L : [])),
  calendar = (h) => said() + questions(shownTopics(), h) + untold()
