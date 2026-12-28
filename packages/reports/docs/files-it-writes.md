---
summary: What the command writes for a Topic, how its part is marked beside a person's text, and why it refuses a file
covers: [packages/reports/src/page.ts]
related: ["[[packages/reports/docs/match-a-result]]", "[[packages/reports/docs/branches]]"]
---
# The files it writes

Part of [reports](../README.md). Code: `src/page.ts`. For each Topic, only inside `<directory>/<topic>/`:

| File | The command's part |
| --- | --- |
| `<reports>/<YYYY-MM-DD>.md` | One part for each Question, with that day's newest result |
| `<page>` | One part for each Question, with its newest result |

A part gives the Question's title, the day, the Work ID and the result as the Host stored it, with its citation block. The day is the one its Work was admitted on, in the time zone of the machine that runs the command. A running or failed Work writes nothing. The part of a Question whose file is gone or at rest stays.

Two things in a result are changed. A line that starts, after any spaces, as one of the markers gets a backslash before its `<`. A code fence that the result leaves open is closed below it.

## The markers

The command owns what is between these two lines and nothing else:

```text
<!-- system:results 3f9a0c12be47 -->
<!-- /system:results 3f9a0c12be47 -->
```

Text outside them is kept as it is. A file without them gets them at its end. **To choose the place on a page, write the two lines there yourself**, with any one word of letters and digits in both.

Inside, `system:result <question> <Work ID>` opens each Question's part. `system:written` on the page lists every Work written for the Topic: that is how the next run knows what the repository holds.

## A refused file

A file whose markers are not exactly one whole part is refused by name and left alone, and nothing is written for its Topic until a person mends it:

- a marker is missing, doubled or indented, or there is a second part;
- an example of the markers stands on lines of its own, also in a fenced block. One inside a line of text is no marker;
- the file has no markers and ends inside an unclosed fence, where an added part would land.

## Which result is shown

A shown result stays only against an older one, also while its Task cannot be read.

- **A result that cannot be read** is left out, and its Work is not listed as written, so a later run writes it. Until then the day's report shows the newest result of that day that can be read, and the page the newest of all. A Topic with nothing else to write gets no commit and no pull request.
- **When the Host does not know the shown Work**, as after a restore from an older backup, the day in the part decides: a result of the same day or a later one replaces it, and any does where a person took the line with the day away.
