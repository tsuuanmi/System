const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined)

// The label of a ref, or the ref; and a text that names Workers by their refs, with their labels.
const called = (r) => own(D.labels, r) ?? r,
  named = (t) => t.replace(/(?<![\w./-])[\w-]+\/[\w-]+(?![\w/-])/g, called)

// A reason of a Work, with its times, the labels of its Workers and no ID of a Work.
const because = (t) => anon(times(named(t)))

// A text to read says "a Work" for the ID of one. An ID in a path stays, and in a command, which stands after an option or in backticks.
const anon = (text) => {
  const t = String(text ?? '')
  if (!/w-[0-9a-f]{16}/.test(t)) return t
  // Every second part is a run of backticks; code ends at the next run of the same length.
  const parts = t.split(/(`+)/),
    ends = [],
    seen = {}
  for (let i = parts.length - 2; i > 0; i -= 2) {
    ends[i] = seen[parts[i].length]
    seen[parts[i].length] = i
  }
  let out = ''
  for (let i = 0; i < parts.length; i++) {
    const end = i % 2 && ends[i]
    if (end) {
      const code = parts.slice(i + 1, end).join('')
      out += /^(?:Work )?w-[0-9a-f]{16}$/.test(code) ? 'a Work' : parts[i] + code + parts[i]
      i = end
    } else out += i % 2 ? parts[i] : parts[i].replace(/(?<![\w./=-])(?<!--[\w-]+ )(?:Work )?w-[0-9a-f]{16}(?![\w/-]|\.\w)/g, 'a Work')
  }
  return out.replace(/\b(?:the|a) a Work\b/gi, (m) => (m[0] < 'a' ? 'A Work' : 'a Work'))
}

// A reason or trouble of a Schedule. Its words say "a Work"; the dialog names the Works apart.
const told = (t) =>
  anon(times(t)).replace(/\b[Ff]iring(s?)\b/g, (_, s, at, all) => (at && !/\. $/.test(all.slice(at - 2, at)) ? 'run' : 'Run') + s)

// A title is shown whole, without the backticks of its Markdown and the ID of a Work, also in the title of its row.
const bare = (t) => anon(t).replace(/`/g, ''),
  tip = (t) => ` title="${e(bare(t).replace(/\s+/g, ' ').trim())}"`
const pr = (p) => (link(p.url) ? `<a href="${e(p.url)}">PR ${e(p.number)}</a>` : `PR ${e(p.number)}`),
  box = (h) => `<div class="box">${h}</div>`,
  none = (t) => `<p class="empty d">${t}</p>`,
  more = (c, w) => (c ? `<p class="d gap">${c} more ${w} not shown.</p>` : '')

// In the table each word of a Worker is apart, so that its column breaks between words only.
const words = (t) =>
    t
      .split(' ')
      .map((w) => `<span class="word">${e(w)}</span>`)
      .join(' '),
  tags = (L, x, say = e) => (L.length ? L.map((w) => `<span class="tag">${say(called(w))}</span>`).join('') : x)

// A column of the page. In the wide layout it scrolls by itself, so the keyboard stops at it; `draw` keeps its place by its ID.
let lanes = []
const lane = (id, name, h, more = '') => {
  lanes.push(id)
  return `<div class="lane${more}" id="${e(id)}" role="region" aria-label="${e(name)}"${wide() ? ' tabindex="0"' : ''}>${h}</div>`
}

// A line of small text and one of a trouble, where there is any; and a fold, which stays as it was left and is `open` until then.
const dim = (t) => (t ? `<p class="d">${e(t)}</p>` : ''),
  bad = (t) => (t ? `<p class="bad">${e(t)}</p>` : '')

const fold = (k, name, h, open) =>
  `<details data-note="${e(k)}"${(S.open[k] ??= open || undefined) ? ' open' : ''}><summary>${name}</summary>${h}</details>`

// When what a dialog shows was read; it may stay open while a new view comes.
const readAt = (more = '') => `<p class="d gap">Read at ${till(D.at)}${more}.</p>`
