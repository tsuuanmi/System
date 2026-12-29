---
summary: Which file of the page holds what, and where a new rule or function goes
covers: [packages/ui/src/page.ts, packages/ui/src/page/index.html, packages/ui/src/page/script/pages.js, packages/ui/src/page/script/events.js, packages/ui/src/page/style/base.css, packages/ui/src/page/style/parts.css, packages/ui/src/page/style/dialogs.css, packages/ui/src/page/style/narrow.css, packages/ui/src/page/style/tasks.css, packages/ui/src/page/style/home.css, packages/ui/src/page/style/rows.css, packages/ui/src/page/style/system.css, packages/ui/src/page/style/quota.css, packages/ui/src/page/style/question.css, packages/ui/src/page/style/phone.css, packages/ui/src/page/style/wide.css, packages/ui/src/page/style/finger.css]
---
# Change the page

Part of [ui](../README.md). `src/page.ts` joins the page when the server starts: `src/page/index.html`, with the files of `style/` and `script/` in the order it names. The scripts are one scope. Each file has the name of its subject.

- A new rule or function goes into the file of its subject. A new file is also named in `src/page.ts`.
- Of two rules that weigh the same the later one holds, so `phone.css`, `wide.css` and `finger.css` stay last.
- What runs outside a function can use only what stands before it.

`pnpm format` formats the styles and scripts too. Keep the empty lines, which `page.test.ts` reads. The lint leaves them out: each file is a part of one program, so a name used in another file looks unused.

## The design

The [`frontend-design` skill](../../../.agents/skills/frontend-design/SKILL.md) has the steps and the rules of the look and the words.

`page.test.ts` limits the words of Home and System. No test uses a browser.
