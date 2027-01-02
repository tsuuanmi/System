const $ = (i) => document.getElementById(i),
  e = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt() + ';'),
  link = (u) => (/^https:\/\//.test(u || '') ? u : '')

let D,
  asking = 0,
  inflight = false,
  reading = false,
  awaited = false,
  timer,
  shownAcc,
  sending = false,
  turn = 0,
  opener,
  pressed,
  want,
  fresh,
  away,
  // The row of a list to bring into view, and the view that was drawn last.
  shownRow,
  drawn

const clock = () => new Date()
const z = (o) => new Intl.DateTimeFormat('en-GB', o),
  hm = (t) => z({ hour: '2-digit', minute: '2-digit' }).format(new Date(t)),
  // A day is in numbers, the day before the month, with the year where that is another.
  dm = (t) =>
    z({ day: '2-digit', month: '2-digit', year: new Date(t).getFullYear() === clock().getFullYear() ? undefined : 'numeric' }).format(
      new Date(t),
    ),
  moment = (t) => hm(t) + ' ' + dm(t),
  // The day of a time, or a day alone, which is the same day wherever the page is read.
  noon = (d) => d + 'T12:00',
  dayOf = (t) => dm(t.length > 10 ? t : noon(t)),
  // The hour of a time of today, else its day, or its day too.
  dayOr = (t) => (dm(t) === dm(clock()) ? hm(t) : dm(t)),
  till = (t) => (!t ? 'at an unknown time' : dm(t) === dm(clock()) ? hm(t) : moment(t)),
  n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`,
  lasts = (ms) => {
    const m = Math.max(1, Math.round(ms / 6e4))
    return m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days'
  },
  ago = (t) => lasts(clock() - new Date(t))

// An ISO time or day in a text of the Host is said as every time and day of the page is, but not a day in a name or a path.
const times = (t) =>
  String(t)
    .replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g, (m) => (isNaN(new Date(m)) ? m : till(m)))
    .replace(/(?<![\w./-])\d{4}-\d\d-\d\d(?![\w/-]|\.\w)/g, (m) => (isNaN(new Date(noon(m))) ? m : dayOf(m)))

const cap = (s) => {
  const m = /^(before|after)-(\d\d)-(\d\d)$/.exec(s || '')
  return m ? `${m[1] === 'before' ? 'Before' : 'After'} ${m[3]}/${m[2]}` : s ? s[0].toUpperCase() + s.slice(1).replace(/[-_]/g, ' ') : ''
}
