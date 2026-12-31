// What only a browser has: the document, the requests, the timers and the history. What the page says, and what was chosen on it, is in
// the program of `blood/`, which gives HTML.
const $ = (i) => document.getElementById(i),
  clock = () => new Date()

// Where the page is one column; every other window has the wide layout, as the style has it. A window that changes from one to the other is drawn anew.
const LIST = matchMedia('(max-width:820px),(max-height:500px) and (pointer:coarse)')
LIST.addEventListener('change', () => draw())
const wide = () => !LIST.matches

// Where the report of a Topic has its contents in a column beside it.
const BROAD = matchMedia('(min-width:1320px)')
BROAD.addEventListener('change', () => draw())

// The facts of the view that the program holds: when it was read, its tag, what went wrong, whether the server reads, and what a press sends.
let F = {},
  // The task whose dialog is open and the one beside the list, by the numbers of what reads their Works; and the report that is drawn.
  T,
  P,
  paper,
  asking = 0,
  inflight = false,
  reading = false,
  awaited = false,
  timer,
  shownAcc,
  shownAsk,
  sending = false,
  settling,
  followed,
  turn = 0,
  opener,
  pressed,
  want,
  fresh,
  away

// The address is the view and, after "?task=", the Project and ID of the task whose dialog is open.
const view0 = (h = location.hash) => h.slice(1).split('?')[0] || 'home'
const named0 = () => {
  const m = /\?task=([^/]*)\/(.*)$/.exec(location.hash)
  if (m)
    try {
      return [decodeURIComponent(m[1]), decodeURIComponent(m[2])]
    } catch {}
}
// Whether a task stands beside the list and not in a dialog.
const beside = () => wide() && view0() === 'tasks'
