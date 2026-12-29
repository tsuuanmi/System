// The Works a reason names, as the Host lists them: from the first of a list, some and "and N more".
const IDS = /(w-[0-9a-f]{16}(?:, w-[0-9a-f]{16})*)(?: and (\d+) more)?/.source,
  many = (l, m) => l.split(', ').length + (+m || 0)

// What the Host itself says before anybody's words, each a whole part of the reason or what `status` cut of one.
// An ID anywhere else is in words of the list, and is "a Work".
const SAID = [
  [/^done on [\d-]+, says the list$/, (m) => m],
  [/ merged, the last on [\d-]+$/, (m) => m],
  [/^((?:its|the result of its) last Work) w-[0-9a-f]{16}(?= failed$| was cancelled$| was not published$|[^;]*…$)/, (_, a) => a],
  [
    RegExp('^the Host holds no Work ' + IDS + '(?=$|;?…$)'),
    (_, l, m) => `the Host no longer holds ${many(l, m) === 1 ? 'a Work' : many(l, m) + ' Works'} it names`,
  ],
  // The same list, cut inside by `status`: how many it named is not known.
  [/^the Host holds no Work [w0-9a-f, -]*(?: a(?:n(?:d[ \d]*(?:m|mo|mor|more)?)?)?)?;?…$/, () => 'the Host no longer holds Works it names'],
  [RegExp('^' + IDS + ' runs?(?=$|;?…$)'), (_, l, m) => `${n(many(l, m), 'Work')} run${many(l, m) === 1 ? 's' : ''}`],
]

const plain = (t) => {
  const parts = t.because.split('; ')
  for (let i = 0; i < parts.length; i++) {
    const form = SAID.find(([x]) => x.test(parts[i]))
    if (!form) break
    parts[i] = parts[i].replace(...form)
  }
  return parts.join('; ').replace(/w-[0-9a-f]{16}/g, 'a Work')
}

const why = (t, says = plain(t)) =>
  says
    .split(/(?<![\w./#-])((?:[\w.-]+\/[\w.-]+)?#\d+)(?![\d…])/)
    .map((s, i) => {
      const p = i % 2 && t.pulls.find((x) => x.ref === s && link(x.url))
      return p ? `<a href="${e(p.url)}">${e(s)}</a>` : e(s)
    })
    .join('')

const reason = (t, hand = t.byHand) =>
  `${t.column === 'unknown' ? 'Could not be checked: ' : ''}${why(t)}${hand ? ' <span class="tag">Written by hand</span>' : ''}`

const ST = { headroom: 'Quota left', blind: 'Quota not known', over: 'Out of quota', resting: 'Resting', 'signed-out': 'Sign-in needed' },
  QN = { five_hour: '5-hour limit', seven_day: 'Weekly limit' },
  COL = [
    ['progress', 'In progress'],
    ['stalled', 'Stalled'],
    ['todo', 'To do'],
    ['waiting', 'Waiting'],
    ['later', 'Later'],
    ['done', 'Done'],
    ['unknown', 'Not known'],
  ],
  GR = [
    ['gemini-website', 'Gemini'],
    ['chatgpt-website', 'ChatGPT'],
    ['deepseek-website', 'DeepSeek'],
    ['kimi-website', 'Kimi'],
    ['muse-website', 'Muse'],
  ],
  CI = { passed: 'CI passed', failing: 'CI failed', pending: 'CI running', none: 'No CI' },
  SETTLED = ['succeeded', 'repaired', 'done']

// What an operation gives that an older Host lacks, in the words of the sentence that says so.
const OPS = {
  'host.status': 'schedules',
  'worker.list': 'Accounts',
  'research.list': 'answers of research',
  'work.list': 'lists of Works',
  'work.show': 'steps of a Work',
  'todo.list': 'whole task lists',
  'research.show': 'whole answers',
}

const lacks = (o) => D.missing?.includes(o),
  newer = (ops) => {
    const w = ops.filter(lacks).map((o) => OPS[o])
    if (!w.length) return ''
    const all = w.length > 1 ? w.slice(0, -1).join(', ') + ' and ' + w.at(-1) : w[0]
    return `<p class="d">${e(cap1(all))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
  },
  cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1)

// Where a part that was not read is said to be not known: a link to why.
const WHY = '<a href="#system" data-to="unread">System says why.</a>'
