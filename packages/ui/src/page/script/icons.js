const NAV = [
  ['home', 'Home'],
  ['research', 'Research'],
  ['tasks', 'Tasks'],
  ['operations', 'Operations'],
]

// The icons: the paths of a 24 x 24 picture.
const ICON = {
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
  tasks: ['M9 6h11M9 12h11M9 18h11', 'M4 6h1M4 12h1M4 18h1'],
  research: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14', 'M16 16l4 4'],
  operations: ['M5 18a9 9 0 1 1 14 0', 'M12 13l4-4'],
  close: ['M6 6l12 12M18 6L6 18'],
  plus: ['M12 5v14M5 12h14'],
  back: ['M15 5l-7 7 7 7'],
}

const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k].map((d) => `<path d="${d}"/>`).join('')}</svg>`
const tabs = (r) => NAV.map(([k, h]) => `<a href="#${k}"${k === r ? ' aria-current="page"' : ''}>${svg(k)}<span>${h}</span></a>`).join('')
