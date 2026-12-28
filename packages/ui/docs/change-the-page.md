---
summary: Which file of the page holds what, the order they are joined in, and the design to keep
covers: [packages/ui/src/page.ts, packages/ui/src/page/index.html, packages/ui/src/page/script/pages.js, packages/ui/src/page/script/events.js, packages/ui/src/page/style/base.css, packages/ui/src/page/style/parts.css, packages/ui/src/page/style/dialogs.css, packages/ui/src/page/style/narrow.css, packages/ui/src/page/style/tasks.css, packages/ui/src/page/style/home.css, packages/ui/src/page/style/rows.css, packages/ui/src/page/style/system.css, packages/ui/src/page/style/quota.css, packages/ui/src/page/style/question.css, packages/ui/src/page/style/phone.css, packages/ui/src/page/style/wide.css, packages/ui/src/page/style/finger.css]
related: ["[[packages/ui/docs/what-it-shows]]", "[[.agents/skills/test/SKILL]]"]
---
# Change the page

Part of [ui](../README.md). `src/page.ts` joins the page when the server starts: `src/page/index.html`, with the files of `style/` and `script/` in the order it names. The scripts are one scope, so each uses the names of the others.

Each file has the name of its subject. The rest is told here:

| File | Also holds |
| --- | --- |
| `base.*`, `parts.*`, `rows.css`, `reasons.js` | What every page uses |
| `state.js` | The layout, the address, and what was chosen and unfolded |
| `looks.js`, `failures.js` | The rows of System |
| `dialogs.js` | Opens a dialog, and what each button in one does |
| `dialogs.css` | Also the dialog of a merge (`#appr`) |
| `question.css` | Also text for a screen reader alone |
| `gate-lines.js`, `fates.js` | The gate's lines in plain words; what became of a pull request |
| `pages.js`, `draw.js` | Each page put together, and drawn |

- A new rule or function goes into the file of its subject; one that several pages use, into those of every page; a rule for one layout alone, into the file of that layout. A new file is also named in `src/page.ts`.
- Of two rules that weigh the same the later one holds, so `phone.css`, `wide.css` and `finger.css` stay last. `narrow.css` comes before the styles of the pages, so a rule there can lose to one of theirs.
- What runs at once, outside a function, can use only what stands before it.

Format the styles and scripts with [Prettier](https://prettier.io) 3, which is no dependency, from the root of the repository. It keeps an empty line, which `page.test.ts` reads as the end of a group of rules:

```sh
npx prettier@3 --no-config --no-semi --single-quote --print-width 140 --embedded-language-formatting off --write 'packages/ui/src/page/{style,script}/*'
```

## The design

After the skill `frontend-design` of [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) (Apache-2.0):

- Name a thing as the operator knows it, not as the code does.
- Give each word one job, and say a thing once.
- A line, a border or a sign says something about the content, or is left out.
- Keep the pages quiet, and let one thing on each stand out.
- An action keeps its name from the button to its result, and a fault says what is wrong and what to do.
- Before you are done, look at a picture of the page at a phone and at a computer, and take one thing away.

A usual Home has at most 110 words, on a computer 125, and a usual System 120: `page.test.ts` holds that. With three questions, a signed-out Account and six Accounts, Home is to be at most 850 points high at 402 x 714; no test measures that.

No test uses a browser. How the page looks is checked by hand in WebKit at 402 x 714 and 874 x 340 with touch, and at 1470 x 820 and 1710 x 976.
