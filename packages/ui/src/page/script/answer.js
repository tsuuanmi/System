// The Markdown of an answer, as text: headings, lists, quotations and code by their marks, and every other line as it stands.
// An address is a link only where it is http or https, and is always seen; of a link in a report its site is.
const TO = /https?:\/\/(?:\\[()]|[^\s<>()])+(?:\([^\s<>()]*\)[^\s<>()]*)*/.source,
  // A backslash before a sign of punctuation is not shown.
  SIGN = /\\([!-/:-@[-`{-~])/.source,
  ADDRESS = RegExp(
    [
      /`([^`\n]+)`/.source,
      SIGN,
      /\*\*(?=\S)([^\n]{1,500}?)(?<!\\)\*\*/.source,
      /\[((?:\\.|[^[\]\\\n])+)\]/.source + `\\((${TO})\\)`,
      `(https?:\\/\\/(?:${SIGN.replace(/[()]/g, '')}|(?!\\[\\^)[^\\s<>"\`|])+)`,
      /\[\^([^[\]\s]+)\]/.source,
    ].join('|'),
    'gi',
  ),
  freed = (t) => t.replace(RegExp(SIGN, 'g'), '$1')

// Of the text that is drawn: the number and the text of each footnote by its name, how many marks each number has so far, and
// whether it is a report.
let feet = new Map(),
  cites = new Map(),
  noted

// The site of an address, as a browser takes it: what stands before an "@" is not it.
const siteOf = (u) => /^https?:\/\/(?:[^\\/?#]*@)?([^\\/?#]*)/i.exec(u)[1].replace(/^www\./, '')

const linked = (label, to) =>
  label === to
    ? `<a href="${e(to)}">${e(to)}</a>`
    : noted
      ? `<a href="${e(to)}">${e(label)}</a> (${e(siteOf(to))})`
      : `${e(label)} (<a href="${e(to)}">${e(to)}</a>)`

const cited = (nth) => {
  const at = `${nth}-${(cites.get(nth) || 0) + 1}`
  cites.set(nth, (cites.get(nth) || 0) + 1)
  if (!noted) return `<button class="c" id="quote-${at}" data-quote="${nth}" aria-label="Source ${nth}">${nth}</button>`
  return `<button class="c" id="cite-${at}" data-foot="${at}" aria-haspopup="dialog" aria-expanded="false" aria-label="Source ${nth}">${nth}</button>`
}

// A line that begins as a fence and is none stands as it is written.
const inline = (t) => {
  if (/^(```|~~~)/.test(t)) return e(t)
  let out = '',
    at = 0
  for (const m of t.matchAll(ADDRESS)) {
    const [all, code, sign, strong, label, to, raw, foot] = m
    out += e(t.slice(at, m.index))
    at = m.index + all.length
    if (code) out += `<code>${e(code)}</code>`
    else if (sign) out += e(sign)
    else if (strong) out += `<b>${inline(strong)}</b>`
    else if (to) out += linked(freed(label), freed(to))
    else if (foot) out += feet.has(foot) ? cited(feet.get(foot)[0]) : e(all)
    // What ends a sentence, or closes a bracket that opened before the address, is no part of it.
    else {
      const bareOne = freed(raw)
      let end = bareOne.length,
        open = bareOne.split('(').length - bareOne.split(')').length
      for (; ; end--) {
        const c = bareOne[end - 1]
        if (c === ')' && open < 0) open++
        else if (!/[.,;:!?*'\]]/.test(c)) break
      }
      const u = bareOne.slice(0, end)
      out += `<a href="${e(u)}">${e(u)}</a>` + e(bareOne.slice(end))
    }
  }
  return out + e(t.slice(at))
}

// The cells of a line of a table, and the table that begins at line `i`: a line of cells over one of as many dashes.
const cells = (t) =>
  t
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((x) => x.trim().replaceAll('\\|', '|'))

const table = (all, i) => {
  if (!all[i].includes('|') || !all[i + 1]?.includes('|')) return
  const head = cells(all[i]),
    under = cells(all[i + 1])
  if (under.length !== head.length || !under.every((x) => /^:?-+:?$/.test(x))) return
  let end = i + 2
  while (all[end]?.includes('|')) end++
  // What a row has beyond the head, as where a bar stands in its words, is in its last cell.
  const line = (L, tag) => `<tr>${head.map((_, n) => `<${tag}>${inline(L[n] ?? '')}</${tag}>`).join('')}</tr>`
  return {
    end,
    html: `<table><thead>${line(head, 'th')}</thead><tbody>${all
      .slice(i + 2, end)
      .map((x) => {
        const L = cells(x),
          k = head.length - 1
        return line([...L.slice(0, k), L.slice(k).join(' | ')], 'td')
      })
      .join('')}</tbody></table>`,
  }
}

// A line that opens a block of code, with its marks and what follows them, and whether a line ends the block of these marks.
const fence = (t) => /^(`{3,}(?!`)(?!.*`)|~{3,}(?!~)(?!.*~))(.*)$/.exec(t) || [],
  closes = (t, tick) => t.startsWith(tick) && !t.replaceAll(tick[0], '')

// Whether each line stands outside a block of code, also of one that a line of a list opens.
const outsideCode = (all) => {
  let within
  return all.map((x) => {
    const rest = x.trim()
    if (within) {
      if (closes(rest, within)) within = undefined
      return false
    }
    within = fence(rest.replace(/^(?:[-*+•]|\d{1,9}[.)])\s+/, ''))[1]
    return !within
  })
}

const HEAD = /^(#{1,6})\s+(.*)$/,
  RULE = /^([-*_])(?:\s*\1){2,}$/

const marked = (text, marks = new Map()) => {
  feet = marks
  cites = new Map()
  noted = false
  return blocks(anon(text).split(/\r?\n/))
}

// The lines as HTML. Of a note it draws tables too, each in a frame that scrolls, and the first line of a quotation that begins
// with a mark, `[!word] Title`, as its title; and it gathers the headings.
const blocks = (all, note) => {
  let out = '',
    lines = [],
    quoted = false,
    code,
    blank = false,
    closed = false
  const lists = [],
    levels = note?.levels ?? []
  // The lines so far as one part: after a line of a list they go on with it.
  const flush = (near) => {
      if (lines.length)
        out += quoted
          ? `<blockquote>${lines.join('<br>')}</blockquote>`
          : near
            ? `<br>${lines.join('<br>')}`
            : `<p>${lines.join('<br>')}</p>`
      lines = []
      quoted = false
    },
    shut = (n) => {
      while (lists.length > n) out += `</li></${lists.pop().tag}>`
    },
    begin = (tag, deep) => {
      lists.push({ tag, deep })
      out += `<${tag}>`
    },
    end = () => {
      if (code) out += `<pre>${e(code.lines.join('\n'))}</pre>`
      code = undefined
    },
    // The name of a language is no word of the text; more than one word is.
    opens = (tick, info) => {
      code = { tick, lines: /\s/.test(info.trim()) ? [info.trim()] : [] }
    }
  let near = false
  const part = () => {
    flush(near)
    near = false
  }
  for (let i = 0; i < all.length; i++) {
    const raw = all[i],
      line = raw.replace(/\t/g, '    '),
      rest = line.trim(),
      deep = line.length - line.trimStart().length,
      [, tick, info] = fence(rest)
    if (code) {
      if (closes(rest, code.tick)) {
        end()
        closed = true
      } else code.lines.push(raw)
      continue
    }
    if (!rest) {
      part()
      blank = true
      continue
    }
    const grid = note && table(all, i)
    if (grid) {
      part()
      shut(0)
      out += framed(grid.html, note)
      i = grid.end - 1
      continue
    }
    const over = closed || (quoted && rest[0] !== '>')
    closed = false
    const item = /^(?:[-*+•]|(\d{1,9})[.)])\s+(.*)$/.exec(rest),
      head = HEAD.exec(rest),
      rule = RULE.test(rest),
      quote = rest[0] === '>'
    // A heading ends the lists before it, and a line after an empty one, a block of code or a quotation those whose items it is not set in to.
    if (rule || head || (!item && (blank || tick || over))) {
      part()
      while (lists.length && (rule || head || deep < lists.at(-1).deep + 2)) shut(lists.length - 1)
    }
    blank = false
    if (rule) out += '<hr>'
    else if (tick) opens(tick, info)
    else if (head) {
      while (levels.at(-1) >= head[1].length) levels.pop()
      levels.push(head[1].length)
      const h = (note?.base ?? 2) + Math.min(4, levels.length)
      out += `<h${h}${note ? headed(head, note) : ''}>${inline(head[2])}</h${h}>`
    } else if (item) {
      part()
      const tag = item[1] ? 'ol' : 'ul'
      while (lists.length > 1 && lists.at(-1).deep > deep) shut(lists.length - 1)
      const top = lists.at(-1)
      if (!top || (deep >= top.deep + 2 && lists.length < 5)) begin(tag, deep)
      else if (top.tag === tag) out += '</li>'
      else {
        shut(lists.length - 1)
        begin(tag, deep)
      }
      const [, mark, more] = fence(item[2])
      out += `<li${item[1] ? ` value="${+item[1]}"` : ''}>${mark ? '' : inline(item[2])}`
      if (mark) opens(mark, more)
      else near = true
    } else {
      if (quote !== quoted) part()
      quoted = quote
      const said = quote ? rest.replace(/^>\s?/, '') : rest,
        [, word, title] = (note && quote && !lines.length && /^\[!([^\[\]\s]+)\][+-]?\s*(.*)$/.exec(said)) || []
      lines.push(word ? `<b>${inline(title || word)}</b>` : inline(said))
    }
  }
  end()
  part()
  shut(0)
  return out
}

// The words of a passage as text: the cells of a row of a table with a dot between them, and no marks of Markdown. A sign after a
// backslash is no mark, so it is another character until the marks are gone.
const wordsOf = (t) =>
    unmarked(
      t
        .split('\n')
        .map((x) => (x[0] !== '|' ? x : /^[|:\s-]+$/.test(x) ? '' : cells(x).filter(Boolean).join(' · ')))
        .join(' ')
        .replace(RegExp(SIGN, 'g'), (_, c) => String.fromCharCode(0xe000 + c.charCodeAt())),
    )
      .replace(/[\ue021-\ue07e]/g, (c) => String.fromCharCode(c.charCodeAt() - 0xe000))
      .replace(/\s+/g, ' ')
      .trim() || t,
  // What the check can say of a passage, the worst first.
  RANK = { 'not found': 0, 'not opened': 1, 'not checked': 1, found: 2 },
  worst = (x) => Math.min(...x.states.map((y) => RANK[y.state]))

// The sources of an answer by their addresses, numbered in the order of the citations, each with its passages as they are
// written and, by their words, what became of them and what their lines `Source:` say beside the address.
const sourcesOf = (citations) => {
  const all = new Map()
  for (const { quote, source, state: given, reason } of citations.filter((x) => x.source)) {
    if (!all.has(source)) all.set(source, { k: all.size + 1, source, written: new Set(), states: new Map() })
    const s = all.get(source),
      state = given === 'unchecked' ? 'not checked' : given,
      words = wordsOf(quote)
    s.written.add(quote)
    if (!(RANK[s.states.get(words)?.state] <= RANK[state])) s.states.set(words, { words, state, beside: [] })
    s.reason ??= reason
  }
  return [...all.values()]
}

// The source that a line `Source:` names, where all these passages are cited from it. The address in the text can have more marks at
// its end. What else the line says goes to the passage above it.
const sourceIn = (line, passages, sources) => {
  const to = /^Source:.*?(https?:\/\/[^\s<>[\]"]+)/.exec(line)?.[1],
    [s] = sources
      .filter((x) => to?.startsWith(x.source) && /^[.,;:!?)*_`']*$/.test(to.slice(x.source.length)))
      .sort((a, b) => b.source.length - a.source.length)
  if (!s || !passages.length || !passages.every((x) => s.written.has(x))) return
  const left = line.replace(s.source, '').replace(/\[([^\]]*)\]\(\)/, '$1'),
    more = left.replace(/^Source:[\s.,;:<>–—-]*|[\s,;:<>(]+$/g, '')
  if (/[\p{L}\p{N}]/u.test(more)) s.states.get(wordsOf(passages.at(-1))).beside.push(more)
  return s
}

// The text without the quotations that the list of the sources shows, each with a mark at the end of the words before it. The name
// of a mark begins with a sign that was taken out of the text, so the text has no such mark of its own.
const MARK = '\u2066'
const unquoted = (text, sources) => {
  const all = text.split(/\r?\n/),
    out = outsideCode(all),
    kept = []
  // The last line that can end in a mark; a quotation, with that line before it; whether the next line goes on with a passage.
  let end,
    open,
    goesOn = false
  all.forEach((raw, i) => {
    const line = raw.trim()
    if (line[0] === '>') {
      const said = line.slice(1).trim()
      open ??= { passages: [], from: kept.length, end }
      if (goesOn && said) open.passages.push(`${open.passages.pop()}\n${said}`)
      else if (said) open.passages.push(said)
      goesOn = !!said
    } else {
      goesOn = false
      if (line || !out[i]) {
        const { from, end: before, passages } = open ?? {},
          s = open && out[i] && sourceIn(line, passages, sources)
        open = undefined
        if (s) {
          const mark = `[^${MARK}${s.k}]`
          kept.length = from
          end = before ?? kept.push('', '') - 1
          if (!/(?:\[\^\u2066\d+\])*$/.exec(kept[end])[0].includes(mark)) kept[end] = kept[end].trimEnd() + mark
          return void kept.push('')
        }
        end = out[i] && !RULE.test(line) && !/^Source:|```|~~~|\\$/.test(line) ? kept.length : undefined
      }
    }
    kept.push(raw)
  })
  return kept.join('\n')
}

// The passages of an answer by source, those with a fault first; the line above them says how the check went.
const quotedHtml = (sources) => {
  const L = veiled(sources.map((x) => ({ k: x.k, to: freed(x.source), reason: x.reason, states: [...x.states.values()] }))).sort(
      (a, b) => worst(a) - worst(b) || a.k - b.k,
    ),
    states = L.flatMap((x) => x.states.map((y) => y.state)),
    faults = ['not found', 'not opened', 'not checked'].map((x) => [states.filter((y) => y === x).length, x]).filter(([c]) => c),
    // An email that shows only once the marks of Markdown are gone is hidden too.
    note = (x) => `<p class="d">${veiled(wordsOf(x)) === wordsOf(x) ? inline(anon(x)) : e(veiled(wordsOf(x)))}</p>`,
    passage = ({ words, state, beside }) =>
      `<blockquote>${state === 'found' ? '' : `<b class="bad">${cap1(state)}</b> `}${e(words)}</blockquote>${[...new Set(beside)].map(note).join('')}`
  return `<details id="quoted" class="src"${faults.length ? ' open' : ''}><summary>Sources <span class="d">${L.length}</span> ${
    faults.length
      ? `<span class="bad">of ${n(states.length, 'passage')}: ${faults.map((x) => x.join(' ')).join(', ')}</span>`
      : `<span class="d">${states.length === 1 ? 'the one quoted passage' : `all ${states.length} quoted passages`} found</span>`
  }</summary><p class="d">Found says that the words are on the page, not that the claim follows from them.</p><ol>${L.map(
    ({ k, to, reason, states }) =>
      `<li id="quoted-${k}" tabindex="-1"><span class="d">${k}</span><div>${
        /^https?:\/\//i.test(to) ? `<a href="${e(to)}"><b>${e(siteOf(to))}</b>${e(to.replace(/^https?:\/\/[^\\/?#]*/i, ''))}</a>` : e(to)
      }${bad(reason && 'Not opened: ' + reason)}${states.map(passage).join('')}</div>${cites.has(k) ? `<button data-unquote="${k}" aria-label="Back to the text of source ${k}">To the text</button>` : ''}</li>`,
  ).join('')}</ol></details>`
}

// The text of an answer and its passages by source, without the block of the citation check at its end. A Host that gives no
// passages has the text shown as it is. A passage without an address is not in the list, so a line says that it was not checked.
const answerHtml = (text, citations, safe) => {
  if (!citations) return safe(text)
  const at = text.lastIndexOf('\n\n---\nCitation check ('),
    sources = sourcesOf(citations),
    marks = new Map(sources.map(({ k }) => [MARK + k, [k]])),
    said = together(safe(unquoted(at < 0 ? text : text.slice(0, at), sources), marks)),
    rest = citations.filter((x) => !x.source).length,
    unread = dim(rest && `Not checked, without an address: ${n(rest, 'passage')} in the text.`)
  return said + unread + (sources.length ? quotedHtml(sources) : '')
}

// The whole text is read when its dialog is open, and only then. Until it is in, the conclusion that the list gives stands there.
// What turns the direction of writing is taken out first, of all that was read: it could hide an email, or the end of an address.
const whole = async (id) => {
  const mine = turn,
    plain = (x) => JSON.parse(JSON.stringify(x ?? '').replace(/\p{Bidi_Control}/gu, '')),
    safe = (t, marks) => marked(veiled(t), marks),
    known = safe(plain(R.results.find((x) => x.id === id)?.conclusion)),
    put = (h) => void ($('whole').innerHTML = h)
  put(known + '<p class="d" role="status">Reading the whole answer…</p>')
  let got
  try {
    got = await within(LONG, async (signal) => {
      const a = await fetch('answer.json?work=' + encodeURIComponent(id), { cache: 'no-store', signal })
      if (!a.ok) throw Error(a.status === 404 ? 'the dashboard no longer lists this answer' : 'the dashboard answered ' + a.status)
      return a.json()
    })
  } catch (x) {
    got = { failed: x instanceof TypeError ? 'the dashboard did not answer' : x.message }
  }
  if (!here(mine)) return
  const { text, citations } = (got = plain(got))
  got = veiled(got)
  put(
    got.missing
      ? `${known}<p class="d">${e(cap1(OPS['research.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
      : got.failed
        ? `${known}${bad(`The whole answer could not be read: ${got.failed}.`)}<p><button data-reanswer="${e(id)}">Try again</button></p>`
        : bad(got.reason && because(got.reason)) + (text?.trim() ? answerHtml(text, citations, safe) : dim('It has no text.')),
  )
}
