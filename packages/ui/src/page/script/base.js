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
  // When the page asked last, and whether an ask of what runs fell due while nobody saw it.
  askedAt,
  missed = false,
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

// An ISO time or day in a text of the Host is said as every time and day of the page is, where it stands as a word of its own. It stays in a name, a
// path, an address and a command, which are copied as they are: a command stands in backticks, or has an option such as `--since` before the date or right
// after it.
const ISO =
    /(?<=^|[\s("'“[*–—])(?:(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))|(\d{4}-\d\d-\d\d))(?=$|[\s)"'”\]*,;:!?…–—]|\.(?!\w))/g,
  OPTION = /(?:^|\s)--?[a-z]/i
const times = (t) =>
  String(t)
    .split(/(`[^`]*`)/)
    .map((s, i) =>
      i % 2
        ? s
        : s.replace(ISO, (m, at, day, from) => {
            const before = s
              .slice(0, from)
              .split(/[,;:.]\s/)
              .at(-1)
            if (isNaN(new Date(at ?? noon(day))) || OPTION.test(before) || /^["']?\s+--?[a-z]/i.test(s.slice(from + m.length))) return m
            return at ? till(at) : dayOf(day)
          }),
    )
    .join('')

const cap = (s) => {
  const m = /^(before|after)-(\d\d)-(\d\d)$/.exec(s || '')
  return m ? `${m[1] === 'before' ? 'Before' : 'After'} ${m[3]}/${m[2]}` : s ? s[0].toUpperCase() + s.slice(1).replace(/[-_]/g, ' ') : ''
}
