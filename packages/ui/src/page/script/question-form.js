// The form of a new Question. What need not be filled in starts with a text that is right as it stands.
const BRIEF = [
  ['title', 'The question, in one line'],
  ['goal', 'What to look at', 4],
  ['decides', 'What the answer decides', 2],
  ['evidence', 'What counts as evidence', 3, 'Official documentation or published measurements count; a forum post alone does not.'],
  [
    'context',
    'What the reader has to know',
    3,
    'This brief is complete: you have no access to any file of the asker beyond the public pages named here.',
  ],
  [
    'constraints',
    'Limits, one a line',
    5,
    'Cite only pages you opened during this run, each with its address and a word-for-word quotation.\nAt most 15 quotations, those that carry the decision.\nAt most 700 words.\nFor a commit, cite its own page with its full hash, never an address that names a branch.',
  ],
]

// The answer of the server names a key of the Task or of the entry; the page says the words of the form.
// `cad` is the cadence picked for a new Schedule when it was sent, and none where an existing one was chosen.
const fieldOf = (k, cad) =>
  (k === 'name' || k === 'at') && cad === undefined
    ? ['qin', `${k === 'name' ? 'Name' : 'Cadence'} of the chosen Schedule`]
    : k === 'name'
      ? ['qname', 'Name of the new Schedule']
      : k !== 'at'
        ? ['q' + k, BRIEF.find((x) => x[0] === k)[1]]
        : cad === 'custom'
          ? ['expr', 'Expression']
          : cad === 'daily'
            ? ['time', 'At']
            : ['cad', 'How often']

const worded = (why, cad) => {
  let field
  const said = why
    .split('; ')
    .map((part) =>
      part.replace(/^(?:Schedule .*?: )?(title|goal|decides|evidence|context|constraints|name|at)(:| must| is)/, (all, k, then) => {
        const [id, word] = fieldOf(k, cad)
        field ??= id
        return word + (then === ':' ? then : ':' + then)
      }),
    )
    .join('; ')
  return { said: `Not done: ${said}.`, field }
}

// The Projects that can take a question: those the page lists that are a workspace of the Host. The one last chosen is the first.
let lastAsked = ''
try {
  lastAsked = localStorage.getItem('ask-project') || ''
} catch {}

const choose = (p) => {
  lastAsked = p
  try {
    localStorage.setItem('ask-project', p)
  } catch {}
}

const askable = () =>
  changes()
    ? [...new Set([...D.projects, ...scheduleProjects()])]
        .filter((p) => D.settings.workspaces?.includes(p))
        .sort((a, b) => (b === lastAsked) - (a === lastAsked))
    : []

// What was typed stays until its Question is added. The open form keeps the Projects it was opened with, in their order.
let draft = {},
  shownForm

const line = (id, word, control) => `<p class="field" id="f${id}"><label for="${id}">${word}</label>${control}</p>`
const qform = (p, offered) => {
  const L = D.settings.entries.filter((x) => x.project === p && x.workflow === 'research'),
    d = draft,
    to = d.qin === '' || L.some((x) => x.name === d.qin) ? d.qin : (L[0]?.name ?? ''),
    cad = d.cad ?? 'h3'
  const fields = (L) =>
      L.map(([k, word, rows, text = '']) =>
        line(
          'q' + k,
          word,
          rows
            ? `<textarea id="q${k}" rows="${rows}">${e(d['q' + k] ?? text)}</textarea>`
            : `<input id="q${k}" autocomplete="off"${d['q' + k] ? ` value="${e(d['q' + k])}"` : ''}>`,
        ),
      ).join(''),
    when = `${line('qin', 'When', `<select id="qin">${L.map((x) => `<option value="${e(x.name)}"${x.name === d.qin ? ' selected' : ''}>${e(x.name)}, ${e(cadence(x.at))}</option>`).join('')}<option value=""${d.qin === '' ? ' selected' : ''}>A new Schedule</option></select>`)}<div id="qnew"${to ? ' hidden' : ''}>${line('qname', 'Name of the new Schedule: lowercase letters, digits and hyphens', `<input id="qname" autocomplete="off" autocapitalize="none"${d.qname ? ` value="${e(d.qname)}"` : ''}>`)}${line('cad', 'How often', `<select id="cad">${CAD.map(([v, h]) => `<option value="${v}"${v === cad ? ' selected' : ''}>${h}</option>`).join('')}</select>`)}<p class="field" id="ftime"${cad === 'daily' ? '' : ' hidden'}><label for="time">At, in the time zone of the Host</label><input id="time" type="time" value="${e(d.time ?? '08:00')}"></p><p class="field" id="fexpr"${cad === 'custom' ? '' : ' hidden'}><label for="expr">Expression</label><input id="expr" autocomplete="off"${d.expr ? ` value="${e(d.expr)}"` : ''}></p></div>`
  // A new Schedule needs a name, so it is not among what is filled in.
  return `<h2>Ask a question</h2><p class="d">The text goes to outside websites, so put nothing private in it.</p><div id="qform">${line('qproject', 'Project', `<select id="qproject">${offered.map((x) => `<option${x === p ? ' selected' : ''}>${e(x)}</option>`).join('')}</select>`)}${fields(BRIEF.filter((x) => !x[3]))}${to ? '' : when}<details><summary id="qfold">Already filled in</summary>${fields(BRIEF.filter((x) => x[3]))}${to ? when : ''}</details><p id="swhy" class="bad" role="alert"></p><p class="gap act" id="qact"><button data-qsend="1">Add the question</button></p></div>`
}

const qsend = async () => {
  if (!free()) return
  const p = $('qproject').value
  choose(p)
  const v = (i) => $(i).value,
    body = { do: 'ask', project: p },
    mine = turn,
    cad = v('qin') ? undefined : v('cad')
  if (v('qin')) body.schedule = v('qin')
  else {
    const k = v('cad')
    body.added = { name: v('qname').trim(), at: k === 'custom' ? v('expr').trim() : expression(k, undefined, v('time')) }
  }
  for (const [k] of BRIEF) body[k] = v('q' + k)
  // What is said of this press stands at its button, and not at a field that the last answer named.
  const w = $('swhy')
  if (w.closest?.('.field')) $('qact').before(w)
  const typed = JSON.stringify(draft),
    before = refusal(),
    k = `ask ${p} ${body.title}`,
    what = 'Ask a question' + (body.title && ': ' + body.title),
    a = await once(k, () => postSchedule(body))
  if (a.why) {
    const { said, field } = a.unknown ? { said: missed(a, TWICE) } : worded(a.why, cad)
    settled0(here(mine), { k, what, said }, field)
    return load(a.unknown)
  }
  // A form that was opened meanwhile holds what was added, and is drawn without it below.
  const same = JSON.stringify(draft) === typed
  if (same) draft = {}
  const when = `Schedule ${a.name} fires next ${a.at ? 'at ' + till(a.at) : till()}${a.before ? `. ${n(a.before, 'Question')} ${a.before === 1 ? 'stands' : 'stand'} before it in its turn.` : ' and asks it then, unless its last Work still runs.'}${a.there ? ` Its directory already held ${n(a.there, 'Question')}, which it asks too.` : ''}`
  S.said = ''
  S.wrote = { do: body.added ? 'restore' : 'change', name: a.name, refusal: before }
  if (here(mine)) show(`<h2>Question added</h2><p class="wrap" role="status">${e(when)}</p>`)
  else {
    S.said = `Saved. ${when}`
    S.saidOn = 'research'
    if (same && shownForm && $('dlg').open) {
      const f = key(document.activeElement),
        fold = () => $('qform').querySelector('details'),
        open = fold()?.open
      openForm($('qproject').value, shownForm)
      if (open) fold().open = true
      if (f) document.querySelector(f)?.focus({ preventScroll: true })
    }
    through(what)
  }
  draw()
  twice = true
  return load()
}

const openForm = (p, offered) => {
  show(qform(p, offered))
  shownForm = offered
}
