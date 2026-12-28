// An empty section is left out.
const sec = (h) => (h ? `<section>${h}</section>` : '')
const NAV = [
  ['home', 'Home'],
  ['tasks', 'Tasks'],
  ['research', 'Research'],
  ['system', 'System'],
]

// The icons: the paths of a 24 x 24 picture.
const ICON = {
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
  tasks: ['M9 6h11M9 12h11M9 18h11', 'M4 6h1M4 12h1M4 18h1'],
  research: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14', 'M16 16l4 4'],
  system: ['M3 12h4l3-7 4 14 3-7h4'],
  account: ['M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M5 20c0-4 3-6 7-6s7 2 7 6'],
  merge: [
    'M7 4a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    'M7 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    'M17 11a2 2 0 1 0 0 4a2 2 0 1 0 0-4',
    'M7 8v8M7 8c0 4 4 5 8 5',
  ],
  ask: ['M4 5h16v11h-9l-4 4v-4H4z'],
  close: ['M6 6l12 12M18 6L6 18'],
  runs: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16', 'M10 9l5 3-5 3z'],
  stalled: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16', 'M10 9v6M14 9v6'],
  failed: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16', 'M12 8v5M12 16v.1'],
  nothing: ['M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16', 'M8 12h8'],
  plus: ['M12 5v14M5 12h14'],
  go: ['M9 5l7 7-7 7'],
  back: ['M15 5l-7 7 7 7'],
  changes: ['M5 4h14v16H5z', 'M9 9h6M9 13h6'],
}

const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k].map((d) => `<path d="${d}"/>`).join('')}</svg>`
const tabs = (r) => NAV.map(([k, h]) => `<a href="#${k}"${k === r ? ' aria-current="page"' : ''}>${svg(k)}<span>${h}</span></a>`).join('')
