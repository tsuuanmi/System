---
summary: Why a Question whose Task the Host refuses stops its Schedule, and what to do
covers: [packages/ui/src/page/script/research.js, packages/ui/src/page/script/schedules.js, packages/ui/src/schedules.ts, packages/ui/src/questions.ts, packages/ui/src/page/script/answer.js, packages/ui/src/page/script/report.js, packages/ui/src/page/style/research.css, packages/ui/src/page/style/answer.css, packages/ui/src/page/style/report.css]
---
# Research

Part of [ui](../README.md).

**Questions** has those of all Topics in one place: what is asked now, and what comes under its day. It leaves out a Question of which no time to come is known. Where the page could not read all of them it says so, and the number in its row ends in "+" or is missing. Older answers that were not read are no reason for that at what is asked now: `status` names the running Works, or says how many it left out.

A next time is "about" after the first, since a Question that fails is asked again. **A Question whose Task the Host refuses stops its Schedule**, since the Host asks that one again each time: the page says why. Correct it or rest it with [`question.change`](../../api/docs/schedules.md#change-a-question): the page changes none. Where the Questions of a Schedule could not be read, the row of its topic says so in place of the time.

That time is the one of the report, or without a report that of the newest answer. The report itself says when it was written, when new results were last looked at where that was later, and when they are next where that is to come: [the keys](files-of-learning.md).
