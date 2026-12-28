---
summary: Which file of the page holds what, and the design to keep
covers: [packages/ui/src/page.ts, packages/ui/src/page/index.html, packages/ui/src/page/script/pages.js, packages/ui/src/page/script/events.js, packages/ui/src/page/style/base.css, packages/ui/src/page/style/parts.css, packages/ui/src/page/style/dialogs.css, packages/ui/src/page/style/narrow.css, packages/ui/src/page/style/tasks.css, packages/ui/src/page/style/home.css, packages/ui/src/page/style/rows.css, packages/ui/src/page/style/system.css, packages/ui/src/page/style/quota.css, packages/ui/src/page/style/question.css, packages/ui/src/page/style/phone.css, packages/ui/src/page/style/wide.css, packages/ui/src/page/style/finger.css]
---
# Change the page

Part of [ui](../README.md). `src/page.ts` joins the page when the server starts: `src/page/index.html`, with the files of `style/` and `script/` in the order it names. The scripts are one scope. Each file has the name of its subject.

- A new rule or function goes into the file of its subject. A new file is also named in `src/page.ts`.
- Of two rules that weigh the same the later one holds, so `phone.css`, `wide.css` and `finger.css` stay last.
- What runs outside a function can use only what stands before it.

Format with [Prettier](https://prettier.io), which is no dependency, from the root of the repository. Keep the empty lines, which `page.test.ts` reads.

```sh
npx prettier@3 --no-config --no-semi --single-quote --print-width 140 --embedded-language-formatting off --write 'packages/ui/src/page/{style,script}/*'
```

## The design

After the skill `frontend-design` of [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official) (Apache-2.0):

- Name a thing as the operator knows it, not as the code does.
- A line, a border or a sign says something about the content, or is left out.
- An action keeps its name from the button to its result, and a fault says what to do.

`page.test.ts` limits the words of Home and System. No test uses a browser: look at the page yourself, at the size of a phone and of a computer.
