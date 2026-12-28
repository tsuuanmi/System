const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined)

// The label of a ref, or the ref; and a text that names Workers by their refs, with their labels.
const called = (r) => own(D.labels, r) ?? r,
  named = (t) => t.replace(/(?<![\w./-])[\w-]+\/[\w-]+(?![\w/-])/g, called)

// A reason of a Work, with its times and the labels of its Workers.
const because = (t) => times(named(t))

// A reason or trouble of a Schedule. Its words say "a Work"; the dialog names the Works apart.
const told = (t) =>
  times(t)
    .replace(/(?:\bWork )?\bw-[0-9a-f]{16}\b/g, 'a Work')
    .replace(/\b[Ff]iring(s?)\b/g, (_, s, at, all) => (at && !/\. $/.test(all.slice(at - 2, at)) ? 'run' : 'Run') + s)

// A title is shown without the backticks of its Markdown.
const bare = (t) => String(t ?? '').replace(/`/g, '')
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

// A line of small text and one of a trouble, where there is any; and a fold, which stays as it was left.
const dim = (t) => (t ? `<p class="d">${e(t)}</p>` : ''),
  bad = (t) => (t ? `<p class="bad">${e(t)}</p>` : '')

const fold = (k, name, h) => `<details data-note="${e(k)}"${S.open[k] ? ' open' : ''}><summary>${name}</summary>${h}</details>`

// When what a dialog shows was read; it may stay open while a new view comes.
const readAt = (more = '') => `<p class="d gap">Read at ${till(D.at)}${more}.</p>`
