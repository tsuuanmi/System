---
summary: Which file of the page holds what, and where a new rule or function goes
covers: [packages/ui/src/page.ts, packages/ui/src/page/index.html, packages/ui/src/page/script/pages.js, packages/ui/src/page/script/events.js, packages/ui/src/page/style/base.css, packages/ui/src/page/style/parts.css, packages/ui/src/page/style/dialogs.css, packages/ui/src/page/style/narrow.css, packages/ui/src/page/style/tasks.css, packages/ui/src/page/style/home.css, packages/ui/src/page/style/rows.css, packages/ui/src/page/style/system.css, packages/ui/src/page/style/quota.css, packages/ui/src/page/style/question.css, packages/ui/src/page/style/phone.css, packages/ui/src/page/style/wide.css, packages/ui/src/page/style/finger.css]
---
# Change the page

Part of [ui](../README.md). `src/page.ts` joins the page when the server starts: `src/page/index.html`, with the files of `style/` and `script/` in the order it names. The scripts are one scope. Each file has the name of its subject.

How a page looks and what it says follows the skill [`frontend-design`](../../../.agents/skills/frontend-design/SKILL.md): read it before you change either.

- A new rule or function goes into the file of its subject. A new file is also named in `src/page.ts`.
- Of two rules that weigh the same the later one holds, so `phone.css`, `wide.css` and `finger.css` stay last.
- What runs outside a function can use only what stands before it.

`pnpm format` formats the styles and scripts too. Keep the empty lines, which `page.test.ts` reads. The lint leaves them out: each file is a part of one program, so a name used in another file looks unused.

## The frame and the scale

- **Two layouts, one edge.** `LIST` in `script/state.js` holds the windows of the one column, and `wide.css` is the rest. Change both together. `BROAD` there says from which width the contents of a report have a column.
- **A column** is made by `lane` in `script/parts.js`. It has an ID, by which `draw` keeps its place, and in the wide layout a tab stop. Its line of focus is thin and there only after Tab: `tab` on the root element says so, as `ptr` says that a pointer was used, which takes every ring away until Tab, or until Enter or space outside a field. It is positioned, so what stands apart for a screen reader scrolls with it and does not make the window longer.
- **Three sizes of text** in `base.css`: `--title` (24 px), `--body` (14 px, on a phone 15 px) and `--small` (13 px). `--field` is that of a field: 16 px on a phone and under a finger. Only what stands in a note or an answer has others.
- **The colours of the Projects** are `--p1` to `--p8` in `base.css`, for light and for dark.

`page.test.ts` limits the words of Home, and reads the frame, the scale and the contrast in the style. No test uses a browser.
