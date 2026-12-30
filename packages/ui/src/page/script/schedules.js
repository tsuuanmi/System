const trouble = (s) =>
  [s.reason, s.troubles[0] || (s.last === 'failed' && 'The last question failed')].filter(Boolean).map(told).join(' · ')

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
    const turn = turns.get(s.name),
      paused = s.entry ? s.entry.paused : s.paused
    // What went wrong before a pause is no trouble of one that is paused.
    const quiet = paused && { reason: undefined, troubles: [], last: s.last === 'failed' ? undefined : s.last }
    return { ...s, ...quiet, turn, paused, nextAt: paused || D.schedulesUnknown ? undefined : (turn?.nextAt ?? s.nextAt) }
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
