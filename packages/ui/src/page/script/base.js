const $ = (i) => document.getElementById(i),
  e = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt() + ';'),
  link = (u) => (/^https:\/\//.test(u || '') ? u : '')

let D,
  R,
  shownSch,
  asking = 0,
  inflight = false,
  reading = false,
  awaited = false,
  twice = false,
  timer,
  hide = false,
  shownAcc,
  edits = 0,
  sending = false,
  moving,
  kept = [],
  aired = '',
  presses = 0,
  followed,
  turn = 0,
  shownAsk,
  spoken,
  opener,
  pressed,
  want,
  fresh,
  away

// What was read is R; what is shown is D, which with "Hide emails" on holds no email.
try {
  hide = localStorage.getItem('hide-emails') === '1'
} catch {}

// An address by its form, also one that was cut off with "…", and with the backslashes before its signs that Markdown does not show. A
// match begins where a word does, and not after such a backslash, so a long line is read once.
const PUNCT = /[!-/:-@[-`{-~]/.source,
  WORD = /[^\s@<>()\[\]{}",;:\\\/]/.source,
  LETTER = /(?:(?:\\+(?=-))?[\p{L}\p{N}-])/u.source,
  MAIL = RegExp(
    `(?<!${WORD}|\\\\(?=${PUNCT}))(?:(?:\\\\+(?=${PUNCT}))?${WORD})+\\\\*@(?:(?:${LETTER}+\\\\*\\.)+\\p{L}${LETTER}+|(?:${LETTER}|\\\\*\\.)*\\\\*…)`,
    'gu',
  ),
  // A known address, with such backslashes or without.
  escaped = (m) => RegExp([...m].map((c) => (RegExp(PUNCT).test(c) ? '\\\\*\\' + c : c)).join(''), 'g')

// A label is hidden whole, also for an address without a dot or one with a character that is not drawn.
const holds = (s) => /\S@\S/.test(s.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, ''))
const veil = (d, accounts = d?.accounts) => {
  if (!hide || !d) return d
  const known = (accounts || [])
      .map((a) => a.email)
      .filter((x) => x?.includes('@'))
      .map(escaped),
    text = (s) => {
      for (const m of known) s = s.replace(m, 'hidden')
      return s.includes('@') ? s.replace(MAIL, 'hidden') : s
    },
    walk = (v) =>
      typeof v === 'string'
        ? text(v)
        : Array.isArray(v)
          ? v.map(walk)
          : v && typeof v === 'object'
            ? Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]))
            : v,
    out = walk(d)
  for (const a of out.accounts || []) if (a.email) a.email = 'hidden'
  if (d.labels) out.labels = Object.fromEntries(Object.entries(d.labels).map(([r, l]) => [r, holds(l) ? 'hidden' : text(l)]))
  return out
}

// What the page keeps of an earlier read is kept as it was read, and is shown through this.
const veiled = (x) => veil({ x }, R.accounts).x

const clock = () => new Date()
const z = (o) => new Intl.DateTimeFormat('en-GB', o),
  hm = (t) => z({ hour: '2-digit', minute: '2-digit' }).format(new Date(t)),
  dm = (t) =>
    z({ day: 'numeric', month: 'short', year: new Date(t).getFullYear() === clock().getFullYear() ? undefined : 'numeric' }).format(
      new Date(t),
    ),
  moment = (t) => hm(t) + ', ' + dm(t),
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

// An ISO time in a text of the Host is said as every time of the page is.
const times = (t) =>
  String(t).replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g, (m) => (isNaN(new Date(m)) ? m : till(m)))

const cap = (s) => {
  const m = /^(before|after)-(\d\d)-(\d\d)$/.exec(s || '')
  return m
    ? `${m[1] === 'before' ? 'Before' : 'After'} ${+m[3]} ${z({ month: 'short' }).format(new Date(2000, m[2] - 1))}`
    : s
      ? s[0].toUpperCase() + s.slice(1).replace(/[-_]/g, ' ')
      : ''
}
