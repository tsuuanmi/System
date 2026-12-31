---
summary: Which file of the page holds what, and where a new rule or function goes
covers: [packages/ui/src/page.ts, packages/ui/src/page/index.html, packages/ui/src/page/style/standard.css, packages/ui/src/page/style/base.css, packages/ui/src/page/style/parts.css, packages/ui/src/page/style/dialogs.css, packages/ui/src/page/style/tasks.css, packages/ui/src/page/style/home.css, packages/ui/src/page/style/rows.css, packages/ui/src/page/style/system.css, packages/ui/src/page/style/quota.css, packages/ui/src/page/style/question.css, packages/ui/src/page/style/phone.css, packages/ui/src/page/style/wide.css, packages/ui/src/page/style/finger.css, packages/ui/src/program.ts, packages/ui/bin/build.ts, packages/ui/src/page/program.json, packages/ui/src/page/program.wasm.br, packages/ui/blood/package.blood, packages/ui/blood/api.blood, packages/ui/src/page/script/base.js, packages/ui/src/page/script/program.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/events.js]
---
# Change the page

What the page says and what was chosen on it is a program in `blood/`, written in [Blood](https://github.com/anomalyco/blood) and run as WebAssembly: a script asks it with a line of JSON, and it answers with HTML. The scripts hold what only a browser has: the document, the requests, the timers, the history and the focus.

| Folder | Holds |
| --- | --- |
| `blood/` | The view as it is read (`view.blood`), what is made of it once (`page.blood`), a file for each page and each part, and what a script can ask (`api.blood`) |
| `src/page/script/` | `program.js` loads the program and asks it; `draw.js` writes the page, `read.js` asks the server, `press.js` sends, `dialogs.js` and `events.js` take what is pressed |
| `src/page/style/` | The style |

`src/page.ts` joins `src/page/index.html` with the files of `style/` and `script/`, in the order it names, when the server starts. The scripts are one scope. A browser keeps the program until its address changes, which it does with the program.

How a page looks and what it says follows the skill [`frontend-design`](../../../.agents/skills/frontend-design/SKILL.md): read it before you change either.

- A new rule or function goes into the file of its subject. A new style or script is also named in `src/page.ts`.
- Of two rules that weigh the same the later one holds, so `phone.css`, `wide.css` and `finger.css` stay last.
- What runs outside a function can use only what stands before it.

## Build the program

The built program is in the repository, compressed, so a Host, the Check and CI need no Blood. After a change in `blood/`:

1. Have the Blood that `blood/package.blood` names, by [its own steps](https://github.com/anomalyco/blood#get-started), with Clang and `wasm-ld`, and its skill in the same repository. It is young: a new version can refuse what this one takes, so change the version by itself.
2. In `packages/ui/blood`, run `blood check` and `blood test`.
3. Run `node packages/ui/bin/build.ts`, and commit `src/page/program.wasm.br` and `src/page/program.json` with the sources. `server.test.ts` fails where the two files are not of these sources and of each other.

A Worker without Blood cannot build it, and says so in its report.

`pnpm format` formats the styles and scripts too. Keep the empty lines, which `page.test.ts` reads. The lint leaves them out: each file is a part of one program, so a name used in another file looks unused.

## The standard

`style/standard.css` holds every colour, face, size and weight of text, space and corner, for light and dark, a phone and a finger. **A new page only applies it:** it takes each value by its name.

- No other style file states a colour, a face, a size or a weight of text. Nor does one state a `margin`, `padding`, `gap` or `border-radius` in px or `rem`, but for 0 and for 1 px on either side of it, the width of a line. Nor does one set a variable, but for `--x` and `--in`. `page.test.ts` fails with the file and the declaration.
- A script touches a style only to set what the page has measured or counted, such as a place or a width in per cent. `page.test.ts` lists these lines and fails with the file and line of any other; a colour, size or space is a class that a style file describes.
- The test does not see a style that a script reaches without writing `style` or `cssText`, such as by `insertRule`, `attributeStyleMap` or a name built from pieces, and it refuses a space or a corner in px and `rem` only, not in another unit.
- There are three sizes of text and the one of a field, also in a report, an answer and a dialog. Rank comes from weight and grey.
- No style limits the width of a text or a report, which fills its column. A heading stands above its text at every width, and but for the line above the Accounts of Home no line parts the columns, the head of a page or of a dialog, or the parts and sources of a report.
- The title of a page, of a dialog, of a report and of what was chosen has one rule, in `base.css`.
- What no name fits takes the nearest one. A new name is a change of the standard, for every page.

The markup states the two colours of the browser's own bar, which no name reaches: change them with the ground of the page.

## The frame

- **Two layouts, one edge.** `LIST` in `script/base.js` holds the windows of the one column, and `wide.css` is the rest. Change both together. `BROAD` there says from which width the contents of a report have a column.
- **A column** is made by `lane` in `blood/parts.blood`. It has an ID, by which `draw` keeps its place, and in the wide layout a tab stop. Its line of focus is thin and there only after Tab: `tab` on the root element says so, as `ptr` says that a pointer was used, which takes every ring away until Tab, or until Enter or space outside a field. Home has a third one under the other two, as high as it needs and at most 45% of the window; with an empty list it stands alone (`idle`), without the line above it and with the whole height below the heading, and scrolls where that is not enough. While only rows of Research wait it stands beside the list in place of the pane (`only`). A column is positioned, so what is positioned in it scrolls with it and does not make the window longer.
- **Results stay in place** by `in_place` in `blood/outline.blood`: `kept` holds the order in which the open page first showed them, and a change of the address ends it.
- **A field in a column** is made by `draft_field` in `blood/feedback.blood`: `draw` writes the page anew, so the field names what it holds in `data-draft`, the program keeps that, and `draw` puts the place of writing back.

`page.test.ts` limits the words of Home, and reads the frame, the standard and the contrast in the style. No test uses a browser.
