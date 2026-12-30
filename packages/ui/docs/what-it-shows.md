---
summary: How Home reads a question of the notes, and what hiding emails leaves visible
covers: [packages/ui/src/view.ts, packages/ui/src/asked.ts, packages/ui/src/failures.ts, packages/ui/src/work.ts, packages/ui/src/icons.ts, packages/ui/src/page/script/base.js, packages/ui/src/page/script/reasons.js, packages/ui/src/page/script/state.js, packages/ui/src/page/script/parts.js, packages/ui/src/page/script/icons.js, packages/ui/src/page/script/draw.js, packages/ui/src/page/script/dialogs.js, packages/ui/src/page/script/home.js, packages/ui/src/page/script/questions.js, packages/ui/src/page/script/faults.js, packages/ui/src/page/script/quota.js, packages/ui/src/page/script/accounts.js, packages/ui/src/page/script/system.js, packages/ui/src/page/script/failures.js, packages/ui/src/page/script/names.js, packages/ui/src/page/script/projects.js]
---
# What it shows

Part of [ui](../README.md).

## Home

**For you** shows what stands under "Asked of the operator" in the [notes](../../../docs/operations/coordinator-notes.md#the-notes) of each Project.

- `<date> <time> UTC: <question?> Recommend: <answer>.` is a question. Of another item the first sentence is shown, and the rest behind a press.
- `#41` in a question can be of another repository than the page takes it for: read in the dialog which one its link opens.
- An address that begins with `https://` is a link, but not one that was cut.

## Hide emails

The switch at the end of Home makes each email it recognizes read "hidden", for a screenshot, in this browser, also one written with a backslash before its signs, as `desk\@example.com`, and in what stays beside the list after it left it. **It hides what is on the page, not what the browser received:** `/view.json` still holds them, and an address cut off before its `@` still shows that part. An address with marks of Markdown after its `@`, as `desk@**example.com**`, is hidden in a name made from a title, which then can lose its other marks too, and can be shown in any other text, also in the title under the pointer. One without a dot in its domain can be shown in both: look before you share a screenshot.
