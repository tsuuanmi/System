const trouble = (s) =>
  [s.reason, s.troubles[0] || (s.last === 'failed' && 'The last question failed')].filter(Boolean).map(told).join(' · ')

// The Schedules of the Host and of its settings, without one that is kept aside. The settings name the Project.
// What the state file tells of the next time goes with the order of the Questions, and may be newer than what the Host said.
// While the Host does not tell its Schedules no next time is known.
const plans = () => {
  const f = D.settings
  if (!f) return D.schedules
  const by = new Map(f.entries.map((x) => [x.name, x])),
    turns = new Map((f.turns || []).map((x) => [x.name, x])),
    off = new Set(f.aside.map((x) => x.name)),
    seen = new Set(D.schedules.map((s) => s.name))
  return [
    ...D.schedules
      .filter((s) => by.has(s.name) || !off.has(s.name))
      .map((s) => {
        const x = by.get(s.name)
        return { ...s, entry: x, project: x?.project ?? s.project }
      }),
    ...f.entries.filter((x) => !seen.has(x.name)).map((x) => ({ name: x.name, project: x.project, entry: x, unread: true, troubles: [] })),
  ].map((s) => {
    const turn = turns.get(s.name)
    return { ...s, turn, nextAt: D.schedulesUnknown ? undefined : (turn?.nextAt ?? s.nextAt) }
  })
}

// An expression of a simple form: every so many minutes or hours, or once a day. A step that does not divide the hour or
// the day begins again with each, so that no such words are true of it.
const simple = (at) => {
  const s = String(at ?? '').trim()
  if (s === 'hourly') return { h: 1, o: 0, m: 0 }
  if (s === 'daily') return { day: 0, m: 0 }
  const x = /^(?:\*-\*-\* )?(\*|\d\d?(?:\/\d\d?)?):(\d\d?(?:\/\d\d?)?)(?::00)?$/.exec(s)
  if (!x) return
  const part = (t) => t.split('/').map(Number),
    [a, b] = part(x[2])
  if (x[1] === '*')
    return b === undefined ? (a < 60 ? { h: 1, o: 0, m: a } : undefined) : a < b && b < 60 && 60 % b === 0 ? { min: b, m: a } : undefined
  const [h, n] = part(x[1])
  if (b !== undefined || a > 59) return
  return n === undefined ? (h < 24 ? { day: h, m: a } : undefined) : h < n && n < 24 && 24 % n === 0 ? { h: n, o: h, m: a } : undefined
}

const worksOf = (s) =>
  [...new Set([s.reason, ...s.troubles].join(' ').match(/\bw-[0-9a-f]{16}\b/g))]
    .map((id) => {
      const t = D.running.find((r) => r.id === id)?.title
      return `<p class="d">Work named here: ${e(t ? `${t}, ${id}` : id)}</p>`
    })
    .join('')

const two = (v) => String(v).padStart(2, '0'),
  every = (c, w) => (c === 1 ? 'every ' + w : `every ${c} ${w}s`)

// The days of an expression in words, and its time of day; nothing where it names days of the week and of the month, or anything else.
const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  and = (L) => (L.length > 1 ? L.slice(0, -1).join(', ') + ' and ' + L.at(-1) : L[0])

const days = (at) => {
  const s = { weekly: 'Mon', monthly: '*-*-01' }[at] ?? at,
    [, week, month, time = '00:00'] =
      /^(?:([a-z]+(?:(?:,|\.\.)[a-z]+)*)(?: \*-\*-\*)?|\*-\*-(\d\d?(?:(?:,|\.\.)\d\d?)*))(?: ([\d*]\S*:\S+))?$/i.exec(s) || []
  if (!week && !month) return
  const nth = week ? (x) => DAY.findIndex((d, i) => [DAYS[i], d.toLowerCase()].includes(x.toLowerCase())) + 1 : Number,
    L = (week || month).split(',').map((x) => x.split('..').map(nth))
  if (!L.every(([a, b, ...more]) => !more.length && a > 0 && a < 32 && (b === undefined || (a < b && b < 32)))) return
  return {
    time,
    words: (week ? '' : 'on day ') + and(L.sort(([a], [b]) => a - b).map((x) => x.map((d) => (week ? DAY[d - 1] + 's' : d)).join(' to '))),
  }
}

// Else a range of hours, or a step of hours that begins again each day; any other expression stays as it is written.
const cadence = (at) => {
  const on = days(String(at ?? '').trim())
  if (on) {
    const each = cadence(on.time)
    if (!each.startsWith('expression ')) return on.words + ', ' + each.replace(/^daily /, '')
  }
  const c = simple(at)
  if (c) return c.min ? every(c.min, 'minute') : c.h ? every(c.h, 'hour') : `daily at ${two(c.day)}:${two(c.m)}`
  const s = String(at ?? '').trim(),
    [, a, b, from, by, m] = /^(?:\*-\*-\* )?(?:(\d\d?)\.\.(\d\d?)|(\d\d?)\/(\d\d?)):(\d\d)(?::00)?$/.exec(s) || []
  if (m < 60 && +a < +b && b < 24) return `every hour from ${two(+a)}:${m} to ${two(+b)}:${m}`
  // A step that runs once a day is not said as one.
  if (m < 60 && +by && +from + +by < 24)
    return `${every(+by, 'hour')} from ${two(+from)}:${m} to ${two(+from + (23 - from - ((23 - from) % by)))}:${m}`
  return s && 'expression ' + s
}

const CAD = [
  ['m15', 'Every 15 minutes'],
  ['m30', 'Every 30 minutes'],
  ...[1, 2, 3, 6, 12].map((v) => ['h' + v, cap1(every(v, 'hour'))]),
  ['daily', 'Daily'],
  ['custom', 'An expression'],
]

const picked = (c) => {
  const k = !c ? '' : c.min ? 'm' + c.min : c.h ? 'h' + c.h : 'daily'
  return CAD.some(([v]) => v === k) ? k : 'custom'
}

// The minutes at which it runs today are kept where the new cadence can hold them.
const expression = (k, c, time) => {
  const m = c?.m ?? 0,
    v = +k.slice(1)
  return k === 'daily'
    ? `*-*-* ${time}:00`
    : k[0] === 'm'
      ? `*-*-* *:${two(m % v)}/${v}:00`
      : v === 1
        ? `*-*-* *:${two(m)}:00`
        : `*-*-* ${(c?.o ?? c?.day ?? 0) % v}/${v}:${two(m)}:00`
}

const changes = () => D.settings?.token,
  aside = (as) => ofBy(D.settings?.aside || []).filter((x) => x.as === as)

// What a press of "Take up again" or "Put back" does at once, and when it asks next, as far as the state file tells.
const resumed = (x) => {
  const what = x.pending
    ? 'sends at once the request that was still pending' + (x.due && new Date(x.due) > clock() ? `, and asks next at ${till(x.due)}` : '')
    : x.due && new Date(x.due) <= clock()
      ? 'asks a Question at once, unless its last Work still runs'
      : x.due
        ? `asks next at ${till(x.due)}${x.retry ? ', and at once as well if its last Work failed' : ''}`
        : x.retry
          ? 'asks at once if its last Work failed'
          : ''
  return what && changes() ? `<br><span class="d">${x.as === 'paused' ? 'Taken up again' : 'Put back'}, it ${what}.</span>` : ''
}

const off = (x, word, button) =>
  `<div class="li"><div>${e(x.name)}<br><span class="d">${e([word + ' ' + till(x.since), cap1(cadence(x.at)), x.project].filter(Boolean).join('. '))}${resumed(x) ? '.' : ''}</span>${resumed(x)}</div>${changes() ? `<button data-sback="${e(x.id)}" aria-label="${button} ${e(x.name)}">${button}</button>` : ''}</div>`

// When a Schedule asks next, as far as it is still to come.
const ahead = (s) => s.nextAt && new Date(s.nextAt) >= clock(),
  nextSays = (s) =>
    s.unread && !D.schedulesUnknown
      ? 'Not read by the Host yet'
      : s.nextAt
        ? (ahead(s) ? 'Next at ' : 'Was due at ') + till(s.nextAt)
        : 'Next time not known'

// The Project chosen on Research, for all of its parts; one that nothing there has any more holds nothing back.
const byNames = () => [
    ...new Set(
      [...D.results, ...(D.learning?.topics || []), ...(D.learning?.refused || []), ...plans(), ...(D.settings?.aside || [])]
        .map((x) => x.project)
        .filter(Boolean),
    ),
  ],
  by = () => (byNames().includes(S.by) ? S.by : ''),
  ofBy = (L) => {
    const p = by()
    return p ? L.filter((x) => x.project === p) : L
  }

const byProject = () => {
  const names = byNames(),
    p = by()
  return names.length > 1
    ? `<div class="row bar"><select id="by" aria-label="Project"><option value="">All projects</option>${names.map((x) => `<option${x === p ? ' selected' : ''}>${e(x)}</option>`).join('')}</select></div>`
    : ''
}

// When a Question was last asked: the newest answer of its Project with its title, which is how a result is matched to a Question.
const wasAsked = (s, q) =>
  q.title &&
  [...D.results.filter((r) => r.project === s.project && r.title === q.title).map((r) => r.at), s.title === q.title && s.askedAt]
    .filter(Boolean)
    .sort()
    .at(-1)

// A Schedule in a fold, by its own name, with its Questions as they come next. One that is asked again after a failure moves
// the others, so their times are "about".
const sch = (s) => {
  const t = s.turn,
    L = t?.questions,
    held = trouble(s),
    read = !s.unread,
    asks = s.last === 'running'
  const row = (q, i) => {
    const at = wasAsked(s, q)
    return `<li>${e(q.title || q.file)}${q.why ? ` <span class="bad">${e(q.why)}</span>` : ''}<br><span class="d">${[at && `asked ${ago(at)} ago`, q.at && read && `next ${i ? 'about ' : ''}${again(q.at)}`].filter(Boolean).join(' · ')}</span></li>`
  }
  // In the wide layout two short lines, and what else there is to say once it is unfolded.
  const w = wide(),
    often = t?.every && `each about every ${lasts(t.every)}`,
    count = L && n(L.length + (t.more || 0), 'question'),
    line = (L) => L.filter(Boolean).join(' · ')
  const due = asks
    ? 'asking now'
    : (s.unread && !D.schedulesUnknown) || !s.nextAt
      ? nextSays(s).replace(/^N/, 'n')
      : (ahead(s) ? '' : 'was due ') + soon(s.nextAt)
  return fold(
    'schedule ' + s.name,
    w
      ? `<span class="head"><span>${e(s.name)}</span><span class="d">${due}</span></span><span class="d">${line([t?.failed ? 'questions not read' : count, often])}</span>${held ? `<span class="bad">${e(held)}</span>` : ''}`
      : `${e(s.name)}<span class="d">${s.entry ? e(cap1(cadence(s.entry.at))) + '. ' : ''}${nextSays(s)}${asks && !held ? ', asking now' : ''}</span><span class="d">${line([e(s.project || 'No project known'), L && count + (t.resting ? `, ${t.resting} resting` : ''), often])}</span>${held ? `<span class="bad">${asks ? 'Asking now · ' : ''}${e(held)}</span>` : ''}`,
    `${w ? `<p class="d gap">${e(line([s.entry && cap1(cadence(s.entry.at)), s.project || 'No project known', t?.resting && t.resting + ' resting']))}</p>` : ''}<p class="gap"><button data-sch="${e(s.name)}" aria-label="Open the Schedule ${e(s.name)}">Open the Schedule</button></p>${t?.failed ? bad(`The questions are not shown: ${t.failed}.`) : ''}${L?.length ? `<ol class="sum">${L.map(row).join('')}</ol>` : ''}${qmore(t?.more)}${(t?.refused || []).map((x) => bad(`${x.file} is not asked: ${x.why}`)).join('')}`,
  )
}

const schedules = () => {
  if (lacks('host.status')) return newer(['host.status'])
  const L = ofBy(plans()).sort((a, b) => new Date(a.nextAt ?? 8e15) - new Date(b.nextAt ?? 8e15)),
    paused = aside('paused'),
    gone = aside('deleted'),
    rest = (k, L, word, button) => (L.length ? fold(k, `${L.length} ${k}`, L.map((x) => off(x, word, button)).join('')) : '')
  return (
    (D.schedulesUnknown
      ? `<p class="d">The schedules are not known. ${WHY}</p>`
      : L.length || paused.length || gone.length
        ? ''
        : none('No schedule yet.')) +
    `<div class="turns">${L.map(sch).join('')}</div>` +
    rest('paused', paused, 'Paused since', 'Take up again') +
    rest('deleted', gone, 'Deleted', 'Put back')
  )
}
