// The Markdown of an answer, as text: headings, lists, quotations and code by their marks, and every other line as it stands.
// An address is a link only where it is http or https, and is always seen.
const ADDRESS =
  /`([^`\n]+)`|\*\*(?=\S)([^\n]{1,500}?)\*\*|\[([^\[\]\n]+)\]\((https?:\/\/[^\s<>()]+(?:\([^\s<>()]*\)[^\s<>()]*)*)\)|(https?:\/\/(?:(?!\[\^)[^\s<>"`|])+)|\[\^([^\[\]\s]+)\]/gi

// The number and the text of each footnote of the note that is drawn, by its name; an answer has none.
let feet = new Map()

// A line that begins as a fence and is none stands as it is written.
const inline = (t) => {
  if (/^(```|~~~)/.test(t)) return e(t)
  let out = '',
    at = 0
  for (const m of t.matchAll(ADDRESS)) {
    const [all, code, strong, label, to, bareOne, foot] = m
    out += e(t.slice(at, m.index))
    at = m.index + all.length
    if (code) out += `<code>${e(code)}</code>`
    else if (strong) out += `<b>${inline(strong)}</b>`
    else if (to) out += (label === to ? '' : e(label) + ' (') + `<a href="${e(to)}">${e(to)}</a>` + (label === to ? '' : ')')
    else if (foot) out += feet.has(foot) ? `<sup>${out.endsWith('</sup>') ? ', ' : ''}${feet.get(foot)[0]}</sup>` : e(all)
    // What ends a sentence, or closes a bracket that opened before the address, is no part of it.
    else {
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

// The cells of a line of a table, and the table that begins at line `i`: a line of at most 3 cells over one of as many dashes.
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
  if (head.length > 3 || under.length !== head.length || !under.every((x) => /^:?-+:?$/.test(x))) return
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

// With `note` it draws tables too, the texts of footnotes as a list at the end, and the first line of a quotation that begins
// with a mark, `[!word] Title`, as its title.
const marked = (text, note) => {
  feet = new Map()
  let all = anon(text).split(/\r?\n/)
  let within
  if (note)
    all = all.filter((x) => {
      const rest = x.trim()
      if (within) {
        if (closes(rest, within)) within = undefined
        return true
      }
      within = fence(rest.replace(/^(?:[-*+•]|\d{1,9}[.)])\s+/, ''))[1]
      const [, k, t] = /^\[\^([^\[\]\s]+)\]:\s*(.*)$/.exec(x) || []
      if (!k || feet.has(k)) return true
      feet.set(k, [feet.size + 1, t])
    })
  let out = '',
    lines = [],
    quoted = false,
    code,
    blank = false,
    closed = false
  const lists = [],
    levels = []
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
      out += grid.html
      i = grid.end - 1
      continue
    }
    const over = closed || (quoted && rest[0] !== '>')
    closed = false
    const item = /^(?:[-*+•]|(\d{1,9})[.)])\s+(.*)$/.exec(rest),
      head = /^(#{1,6})\s+(.*)$/.exec(rest),
      rule = /^([-*_])(?:\s*\1){2,}$/.test(rest),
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
      const h = 2 + Math.min(4, levels.length)
      out += `<h${h}>${inline(head[2])}</h${h}>`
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
  if (feet.size) out += `<hr><ol>${[...feet.values()].map(([, t]) => `<li>${inline(t)}</li>`).join('')}</ol>`
  return out
}

// The whole text is read when its dialog is open, and only then. Until it is in, the conclusion that the list gives stands there.
// What turns the direction of writing is taken out first: it could hide an email, or the end of an address.
const whole = async (id) => {
  const mine = turn,
    safe = (t) => marked(veil({ t: String(t ?? '').replace(/\p{Bidi_Control}/gu, ''), accounts: R.accounts }).t),
    known = safe(R.results.find((x) => x.id === id)?.conclusion),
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
  const { text } = got
  got = veil({ got, accounts: R.accounts }).got
  put(
    got.missing
      ? `${known}<p class="d">${e(cap1(OPS['research.show']))} need a newer release of System than this Host runs (${e(D.host.release)}).</p>`
      : got.failed
        ? `${known}${bad(`The whole answer could not be read: ${got.failed}.`)}<p><button data-reanswer="${e(id)}">Try again</button></p>`
        : bad(got.reason && because(got.reason)) + (text?.trim() ? safe(text) : dim('It has no text.')),
  )
}
