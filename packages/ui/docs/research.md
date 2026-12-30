---
summary: Why a Question whose Task the Host refuses stops its Schedule, and what to do
covers: [packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/page/script/schedule-dialog.js, packages/ui/src/schedules.ts, packages/ui/src/questions.ts, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/report.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/report.css]
---
# Research

Part of [ui](../README.md).

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it with [`question.change`](../../api/docs/schedules.md#change-a-question): the page changes none. Where the Questions of a Schedule could not be read, the row of its topic says so in place of the day.
