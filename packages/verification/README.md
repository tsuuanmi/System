# verification

Runs a repository's one Check on one exact commit and reports what happened. It decides nothing: the Work Controller
turns the result into a Verdict. The enabled `verifiers` row also registers deterministic Workers: three that check and write quotations in research reports, and three that measure and judge the limits of an engineering case. Containment, under bubblewrap and [on macOS](#the-containment-on-macos) under `sandbox-exec`, is there and **off** by
default ([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)): the Check runs as the operator would
run it, and `sandbox: true` on the row turns the containment on.

## Built on

What it is built on is in the [package layout](../README.md#built-on). Page text uses MIT
[html-to-text](https://github.com/html-to-text/node-html-to-text), version 10.0.1,
with inline formatting so headings, links and lists do not change the words or punctuation.

## What is here

| Path | What it is |
| --- | --- |
| `src/contain.ts` | The bubblewrap argument list for a policy (`containArgs`), the rules of a macOS profile for the same policy (`containRules`), the directories to hide on each (`dataRoots`, `dataRootsMacos`), the toolchain directories to bind back (`toolchainRoots`), and the trial run (`probe`). |
| `src/checks.ts` | The `checks` row and `checkRunner(config, { subprocess })`, which returns the `Checker` of `@system/work`. |
| `src/remote.ts` | [Checks on other machines](#checks-on-other-machines): the `machines` of the row, when a Check goes to one, and the way back to the Host's own machine. The calls over `ssh` and the git bundle are made by [`@system/work/ssh`](../work/README.md#calls-to-another-machine). |
| `src/protocol.ts` | The requests and answers of those calls, and their version. |
| `bin/check-machine.ts` | The program that runs on the other machine. |
| `src/scratch.ts` | The scratch directory of an Attempt of a Check or a case: its name, the checkout in it, its removal and its settlement. |
| `src/index.ts` | The `verifiers` row, registering the citation and engineering Workers through `Worker`. |
| `src/citations.ts` | Quotation parsing, public-address policy, bounded page fetching and the result block. |
| `src/page-text.ts` | The thread that reads one long page: the text of its HTML or XML, or the strings of its JSON. |
| `src/pdf-text.ts` | The contained program that turns one PDF into text. |
| `src/engineering.ts` | The case file, its two commands and the table of limits. |
| `tests/` | Real git repositories in temporary directories, a real `ctx.subprocess` from a small Cordis tree (`tests/support/`) and the real `bwrap`. |

## Rows

| Row | Module | State |
| --- | --- | --- |
| `checks` | `src/checks.ts`, injects `work` and `subprocess` | Registers the runner with `ctx.work.registerCheck` and takes it out when the tree is disposed. |
| `verifiers` | `src/index.ts`, injects `work` and `subprocess` | Enabled, with no configuration; registers `citations/note`, `citations/gate`, `citations/quote`, `engineering/measure`, `engineering/faults` and `engineering/verdict` until disposal. |

### Citation Workers

The three Workers use runtime `citations`, offer all three `tier.*` capabilities and report no
usage, model or quota. Instructions do not select their behaviour. `note` and `gate` check the first
text of `inputs`, and return it unchanged followed by their result block. `gate` reads no other text;
the others `note` reads are texts of the same Work with their own result blocks.

- `citations.note` always succeeds after a completed check, even with a `fail` Verdict. When the other texts it
  reads list as found, at the same address, every passage that is now
  not found or not opened, the block says so in one line.
- `citations.gate` fails its Attempt on `fail`, naming the counts and first absent quotation with
  its address in one line. Aborting either Worker cancels its Attempt and stops fetches.
  After the Host was killed during a citation step, the next one records that Attempt [lost](#settlement-after-a-restart).
  A step that a kill or a stop of the Host cut off [runs again once](../work/README.md#slots-ownership-and-restart) on the same Worker.
  A second such stop fails the step: an `attest` Work ends failed, and a `research` one too, unless the step is of a lane its pool
  [can go on without](../work/README.md#lanes).
- `citations.quote` fetches nothing and uses no model. It reads two or more texts: the first is the
  text to complete, the others carry a citation result block. The result quotes only passages those
  blocks list as found.

  In the first text, a quotation line that holds a label (a label line) is replaced by quotations of the
  labelled passages, in the order of the labels, each as its checked text wrote it. Label lines with nothing but empty quotation
  lines between them form one group; in a group, passages next to each other with the same address share one `Source:` line. Every label on the line
  counts, and what stands beside them is dropped, as are empty quotation lines among them and the quotation's own `Source:` line.
  Every line that is no quotation is returned as written, apart from what is left out, as below.
  Only the last block of a checked text, the one the check appended, lists labels; passage and address are read from
  the text before it. A label whose name no checked text has is read as the label of the one checked text whose name is the same before its last dot (`x.citations` for
  `x.report`), or is the label's name followed by a dot and a last part (`x` for `x.report`), if exactly one is; no other
  likeness counts.

  Only in this first text, two more lines count as quotation lines: one that opens in a list item (`- > words`), unless it
  holds no label and the next line that is not blank is a label line (`- > 50% more was sold.`), and one without `>` that
  continues the paragraph of a quotation line without a label. Lines of the second kind count only when a `Source:` line ends
  them, directly or after one blank line. Where a line that holds a label, a list item, a heading or another line that is
  never part of a statement (below), or another blank line stands before that `Source:` line, they do not count. Other lines without `>` are prose and stay.

  Quotation lines without a label are the text's own quotation. One with the words, normalised as for matching, and the
  address of a found passage counts as that passage and is written as its report wrote it. Any other counts as a wrong label.

  A label that is not listed as found is left out. Quotations that only blank lines part count
  together: with one found passage among them, the others just disappear. With none, the statement
  directly above gives way to one line, which says that a statement was left out and names the
  labels; for a quotation of the text's own it says that no citation check found it, and repeats none of its words.
  The statement is all the neighbouring lines there that are not blank, list items included,
  as one label line may bear a whole list; the line that replaces it takes the form of the first of them. Empty quotation
  lines between the statement and the labels do not part them. A heading, a
  table row, a quotation, a `Source:` line, a code fence and a rule or heading's underline are never
  part of it, and a statement whose last line ends in a colon stays. Where no statement is left to
  give way, the line says that a passage was left out and stands in place of the labels. A blank
  line parts a "Left out" line from text directly below it that is no list item.

  A text that keeps no passage fails the step when the given blocks list any passage as found, naming
  how many and the wrong labels: it rests on nothing the checks found. With no passage found, such a text succeeds.

Which steps run them, and on which texts: [`work`](../work/README.md#investigate-and-research).

The written form is consecutive lines beginning with `>`, joined by one space; leading white
space before `>` and `Source:` is ignored. Lines in a closed code fence are no quotation, and `citations.quote` returns them as written,
unless one of them begins with `>`, also in a list item, and a `Source:` line with an address ends its paragraph, directly or after one blank line: that whole fence is read as text, a fence inside it included;
a closed fence that alone makes up the text is read, and returned by `citations.quote`, without its two fence lines;
a fence that nothing closes is none. A block of a version below 6 numbers the quotations in a closed code fence too, and its labels are read so. A `Source:` line follows after at most one empty
line. Quotations separated by at most one empty line share the `Source:` line after the last;
prose or a second empty line breaks the run. A quotation or run without a source stays without one.
Only the first HTTP(S) address on the `Source:` line is read, ending before white space,
`<`, `>`, `[`, `]` or `"`. Balanced round brackets belong to the address. Trailing `.,;:!?`
and a trailing `)` when there are more closing than opening round brackets are removed,
repeatedly until neither applies, as in GitHub Flavored Markdown autolinks. Other prose is ignored.
For example:

```markdown
> Supporting words from
> the opened page.

Source: https://example.org/page
```

Each run makes one GET per distinct address, including failed opens, with no retry or cache between
runs. It reads at most 40 quotations and 20 addresses; further sourced quotations are not opened.
The download of a page, including its redirects, has 20 seconds and an 8 MiB body limit; one that
is larger is not opened, and one that takes longer has reason `timed out`. The page-text parser uses the same 8 MiB input limit.

A PDF (`application/pdf`) is turned into text by `pdftotext` of Poppler, when the Host finds it on its `PATH`. A PDF of the
web is untrusted input, so the program runs under bubblewrap: it has the PDF on its standard input, the system directories
read-only, nothing to write to, no home, no network and no variable of the Host, only the mark of its Attempt, 1 GiB of address space for each process,
20 seconds of its own and an output of at most 8 MiB. bubblewrap can outlive a stop that comes while it starts; the 20 seconds
are counted inside, so they end that too, and after a kill of the Host [the next one](#settlement-after-a-restart) does so at its start. Without the program, or when it or bubblewrap cannot start, the PDF is not opened,
with reason `no PDF reader`; one that gives no text,
fails or passes a limit has reason `unreadable PDF`, a scan or one with a password included. The text can lack words that
the page shows, in a table or a formula for example, so it can prove a passage found, never absent: a quotation with a
passage that is not in it counts as not opened, with reason `words not in the text of the PDF`, and its other passages
keep their `found` lines.

HTML, or a page of an XML type, of more than 65,536 characters is turned into text in a thread of its own, so the Host goes on
with its other work meanwhile. The thread has 20 seconds of its own, however long the download took,
4 MiB of stack and 1,024 MiB of heap (V8's old generation), and is stopped when its time or the Attempt
ends. A shorter page is read in the Host's process and on its stack, and can hold the Host for up to half
a second on a loaded machine. A page that needs more time, stack or memory than that is not opened, with
reason `page too complex`: one nested tens of thousands of levels deep, or some thousands when it is
short. The parser's time is quadratic in the nesting. No number of levels is fixed, because `<li>` and
`<p>` without end tags can nest in the parser on an ordinary long page.

The strings of a JSON page (`application/json`, `text/json` or `application/*+json`) are decoded within the same limits, those of a page
of more than 65,536 characters in such a thread. When they are not known within them, the page is still compared as served,
and a passage that is not there counts as not opened, with reason `page too complex`.

A page of 8 MiB on Node 24, among the hungriest tried, needs more than 768 MiB of heap and fits into 1,024. A lower limit is not a safer one:
V8 can end the whole process when a thread runs out, as it did in 1 of 5 runs of that page with 512 MiB.
A V8 heap flag on the Host's command, such as `--max-old-space-size`, replaces the limit of the thread.
The search for the nearest words of absent passages runs in the Host's process and can hold it for some seconds on the worst
pages, about 8 s with 8 MiB of short words and 40 absent passages on a loaded machine.

Each opened page's text and body are normalised once
per run and compared with all its quotations at once; the run's page map retains only the passages it does not hold. Only HTTP(S), and text,
JSON and PDF content types, are accepted. Encoded bodies are not opened; the request asks for identity
encoding. The request uses `System-citations/1`, with no cookie or credentials; addresses containing
credentials are refused. Before each connection, including up to five redirects, all resolved
addresses must be public. Loopback, private, link-local, unique-local, carrier-grade NAT,
unspecified and special-purpose ranges are refused in IPv4 and IPv6. The checked address is pinned
in the connection while the URL's Host and TLS name are preserved. The resolver replacement used
by package tests is a function argument, never Profile configuration.

A page is read as UTF-8, whatever it declares, when decoding it so replaces no more invalid sequences with U+FFFD than
it reads other characters outside ASCII, a U+FFFD that the page itself holds counting as neither; so also one in an
encoding such as ISO-2022-JP whose bytes are valid UTF-8. Any other page is read in the encoding named by the `charset`
parameter of its first `content-type` header value, which also gives its media type. When that names none that is known,
an HTML page is read in the first known encoding declared by the `meta` elements that the HTML parser finds in its first
1024 bytes, in `charset` or as that parameter of the media type in the `content` of an `http-equiv="Content-Type"`.
Without a known encoding, or when the one a `meta` element gives is UTF-16, the page is read as UTF-8 all the same.

HTML tags and entities are handled by the page-text parser. The page text begins at the `body` element, or at the beginning of a page
without one, and goes on behind an early `</body>`. The page's titles and its `meta` elements named `description`, none inside an `svg` or a `template`,
count like it, their entities decoded, each as a text of its own: a passage must stand within one of them or within the rest, not across two.
A page of the type `text/xml` or `text/*+xml` has `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and its numeric entities decoded once in its page
text, which keeps the tags. Before matching, both sides are brought to composed
characters (NFC), `‘` and `’` are read as `'`, and `“` and `”` as `"`, and then every white space character, backtick,
asterisk, pipe, square bracket, invisible format character (`\p{Cf}`: a soft hyphen, a word joiner, a zero-width
non-joiner) and U+034F (a combining grapheme joiner) that stands before a combining mark is removed, in the quotation, page text and body as served.
In a run of combining marks, U+034F is first put between each 30 and the next mark, the bound of Unicode's [Stream-Safe Text Format](https://www.unicode.org/reports/tr15/#Stream_Safe_Text_Format):
the time that JavaScript's `normalize` takes grows with the square of the length of such a run. As it is removed again, it parts no match. But marks are put in their
canonical order only within each 30, so a text with more than 30 marks on one letter is sure to match only in the same spelling, not composed against decomposed.
A page of 8 MiB that is one such run held the process of the check for 0.5 to 3.1 s on a busy machine, depending on the marks, on where the run is and on whether the nearest words are looked for.
An empty quotation line separates passages of one quotation; an empty last line adds none. A quotation
is found when every passage is found, in any order on the page; every passage not found is named, and
the first one is reported in the gate's reason.
A passage matches either as written or with each quoted line's initial Markdown marker
removed and Markdown links `[words](address)` read as `words`. A marker is a number followed
by `.` or `)`, a single `-`, `*` or `+`, or one to six `#`, followed by white space.
Numbers and `#` inside a line and parentheses outside links remain text. Every passage must
match in full in one of these forms; words between its parts cannot be dropped. An absent
passage is reported as written. The HTML page text omits MathML `annotation` and
`annotation-xml` elements so machine-readable formula sources do not repeat the drawn formula.
The page text of a JSON page is the page as served. When the page parses, a passage that is not there is looked for in its strings too,
names included, with their escapes decoded: `he said "go home"` is found in `"he said \"go home\""`. The strings count like a page text,
except that a passage must stand within one of them, not across two. A JSON page that does not parse is compared only as served.
A match in the page text counts as found, and for a passage of several words one in the body as served too. It counts only
where the page says the passage:

- It does not begin or end within a word or a number of one text, as the page reads before anything is removed: not between two letters,
  not between two digits, and not between a digit and a `.` or `,` that a digit follows. `5% of patients` is not found in
  `45% of patients` or `4.5% of patients`, `effective` not in `ineffective`. A `.` or `,` after a letter, a closing bracket or
  quotation mark, `%` or another `.` belongs to no number: `adults.` is found in `adults.12 Then`. A letter beside a digit is an edge (`10` in `10mg`, a word
  before its footnote number), and so is any place between letters of a script that writes no space between words, such as
  Chinese, Japanese or Thai. In the body as served, so is the place before an escape and the place after one (`\n`, `\u003e`, or `\x3e` and
  `%3E` when they stand for a mark or a space). In the body of an HTML or XML page, an entity beside the passage counts as the character it stands
  for, and a comment as nothing: `effective` is not found in `in&shy;effective`, nor `5% of patients` in `4<!-- -->5% of patients`.
- Where an element of HTML begins or ends the passage can begin and end, whatever stands beside it: `We asked` is found in
  `<b>METHODS</b>We asked`, `in 2020` in `in 2020<sup>12</sup>`.
- Digits that the passage writes side by side are not parted on the page by a table cell, a block, a line break, a tab, a
  pipe or more than one space: `Deaths 35` is not found in the cells `Deaths`, `3` and `5`, `Deaths 3 5` is.
  In the source of an HTML page a line break, a tab and more than one space part digits inside a `pre` element that holds no other, and are one space in ordinary text.

Two results of this rule are accepted. A word that an element parts can be cut there: `tension fell` is found in
`<b>Hyper</b>tension fell`. And a year with its footnote number written as plain text reads as a decimal: `in 2020` is not found in
`in 2020.12 Then`.

A passage that is absent as written is looked for again with these set aside, and nothing else:

- One pair of double quotation marks, straight or curly, around the whole passage, also with closing marks behind the second one, which stay.
- The tags `<br>`, `<br/>` and `<br />`, each read as a line break. When one stands between two digits, also with a `.` or `,` beside it,
  all tags of the passage stay: `Room 3<br>5 beds` is not found in `Room 35 beds`.
- Closing marks: the run of `.`, `,`, `;`, `:` and `…` that the passage ends in. This counts only in the page text, not in the body of an HTML
  page as served, and only where directly behind the passage the page has a line break (spaces at the end of a line do not count), its end, or a run
  of at most 20 of the same marks and then white space or its end: `the Pro plan.` is found in `the Pro plan, which`, not in `the Pro plan which`, and `$99.` not in `$99.50`.
  In the text of a PDF, two spaces side by side count as a line break here.

The rules above hold for what is left, and it is not found when it has no letter and no digit. Marks inside a passage, other
marks at its ends such as `%`, `?`, `!` and brackets, and a mark at its beginning that is not half of the pair are never set aside.

All passages of one check, whichever quotation holds them, share one bound: as many characters as 160 walks over a page of 8 MiB, where
each place looked at counts as 2,000 characters and the length of the passage. Each further search for a passage counts like the first, and so does one in the strings of a JSON page, which
comes after all passages were looked for in that page as served: many absent passages on a large JSON page leave less for the pages after it. A passage not decided when it is met is neither found nor absent: it has no
line of its own, and its address has a `not opened` line with reason `search limit`. The check of a page of 8 MiB that holds its passages only
within other words or numbers held the Host's process for 3 to 5 s on a loaded machine, the normalising of the page included, with 40 passages as with 2,000.

A quotation empty after
this removal is not found on an opened page that can prove a passage absent. Case, dashes and all characters
not named above count exactly. An absent quotation on an opened page gives `fail`. At least one quotation, all found, gives `pass`. With no quotations,
or any without a source, not opened or beyond limits and none absent, there is `no verdict`.
HTTP errors, timeout, size, complexity, content-type, address or redirect refusals are not opened, with a short
reason; they do not fail the Attempt. HTML browser-check pages are also not opened, with reason
`browser check`: at most 300 characters of page text that begins with “Checking your browser before
accessing” or with “Request unsuccessful.” followed by “Incapsula incident ID:”, that is only “Just a moment...”, or whose
body holds `_cf_chl_opt`, the settings of a Cloudflare challenge; or empty page text
with a body of at most 1000 characters that has a script element outside HTML comments
with an attribute named exactly `src` whose value starts with
`/_Incapsula_Resource?`. Text signs are case-insensitive.
The check does not try to pass, wait out or retry these pages.

A page can also open and still prove no passage absent. Then a quotation with a passage that is not on it counts as not opened, as with a PDF,
while a passage that is on it is found. The reasons are `HTTP 202`; `page too complex`, for JSON whose strings are not known within the limits; `no page text`, for a page that only holds a script, for example, or a script and a title without a `body` tag;
`needs JavaScript`, for HTML of at most 300 characters of page text that asks for JavaScript, or JS, to be enabled, or that has a script a browser runs and
outside its titles and `template` elements only the text of its `noscript` elements, in any language, or nothing; `leads on to another page`, for HTML of at most 300 characters of page text whose
first `meta` refresh, one in `noscript` included and one in `template` not, names an HTTP(S) address other than the page's own, the part from `#` on aside: the check does not follow it;
`still loading`, for HTML of at most 300 characters of page text that has such a script and outside its titles, `template` and `noscript` elements only a loading notice, such as
“Loading...”, “Please wait” or the like in German, French, Spanish, Italian, Portuguese, Russian, Chinese or Japanese; and
`redirected to the home page <address>`, when a redirect led from another path to the path `/`, on any host. After any other redirect
the `not found` line names the final address. Both are written without the query, which can hold a token. Entailment is not judged.

The output Artifact appends this block, using the earlier step's ID and SHA-256 of its exact text:

```text
---
Citation check (citations, version 6) of step <step id>, sha256 <hash>: <pass | fail | no verdict>
<n> quotations: <a> found, <b> not found, <c> not opened, <d> without a source.
- found: [<step id>:<n>] "<first words, at most 80 characters>"
- not found: [<step id>:<n>] "<words, at most 200 characters>" at <address>[ (redirected to <final address>)][; nearest on the page: "<words of the page, at most 200 characters>"[ (the quotation goes on, and its further words differ from the page)]]
- not opened: <address> (<reason>)
The passages not found or not opened here were found by an earlier citation check of this Work.
This check shows the words are on the page, not that the report's claim follows from them.
```

A passage's label is `[<step id>:<n>]`: `n` counts passages from 1 over all quotations of the
checked text in reading order. Every passage found on an opened page has a `found` line, including
those of a quotation with another passage absent; every absent one has a `not found` line, but those of a page that proves none absent.
For the first 40 absent passages of a check, that line also shows the nearest words of the page text when a place there
has at least 70% of the passage's words (of a longer passage, its first 200) in the same order, marks and case aside.
The search takes the first stretch of the page, as long as those words, that shares most words with them in any order, and
looks for the order only there and up to that length before and after it. So a place with the words in order can stay
unfound when a jumbled copy of them comes first.
Spaces and dashes part words; `"` is written as `'`, and control and format characters are taken out. When the line cuts
the passage and its words from the cut on are not those of the page at that place, marks and case aside, the note in
parentheses says so, whatever differs before the cut. An uncut passage gets no note. No nearest words does not prove a
quotation invented, and the Verdict is the same either way.

Only applicable detail lines appear. This block is the Verdict record; `work.show` has no new field.

### Engineering Workers

Three Workers with runtime `engineering` carry the program steps of the
[`engineering`](../work/README.md#engineering) Workflow: `engineering.measure`, `engineering.faults` and
`engineering.verdict`. They offer all three `tier.*` capabilities and use no model.

Each reads the case itself from the commit the Work pinned. The Task's `case` is either the ID of a case, for the file
`cases/<id>.yml`, or the path of the file from the root of the repository, `<directories>/cases/<id>.yml`. A value with a
`/` is a path: one that is absolute, has an empty, `.` or `..` part, or does not end in `cases/<id>.yml` is refused. No
directory is searched, and neither form falls back to the other. The case and the checkout come from that commit as it is: replacement refs (`git replace`) of the repository are not followed.

```yaml
id: small                       # the name of the file
system: The Host of this test   # what is judged, one line
limits:
  - id: start
    statement: the Host starts quickly
    unit: s
    max: 10                     # a number under max or under min, one of the two
measure: node measure.mjs       # one command
faults: node faults.mjs         # one command
faultsRepeatable: true          # optional: faults may run again after a stop of the Host
```

A case that is missing, is no YAML, has an unknown or missing field, repeats a limit ID or gives a limit neither or
both of `max` and `min` fails the Attempt before any command runs, with a reason that names the file and the field. So
does a Task whose `since` and `until` are not ISO times with a zone, in that order.

A step that a kill or a stop of the Host cut off [runs again once](../work/README.md#slots-ownership-and-restart). `measure`
only reads and `verdict` only compares, so both always do. `faults` may have been cut off with a fault in place, and nothing
here can see that. It runs again only where the case says `faultsRepeatable: true`: a second run is safe wherever the first
one ended. Without that its second Attempt fails before the command runs, with a reason that says so, also when the first was
cut off before its command began. A release that does not know the field refuses a case that has it.

`measure` and `faults` run their command with `/bin/sh -c` in a checkout of the pinned commit, in a
[process namespace](../runtime/README.md#the-process-namespace) of its own. A trial namespace is made first: when that
fails, the step fails with `no process namespace can be made`, the command does not run and the case gets no verdict.

| The command gets | `measure` | `faults` |
| --- | --- | --- |
| `SYSTEM_SINCE`, `SYSTEM_UNTIL` | The window, as the Task gives it | The same |
| `SYSTEM_HOME` | The home of the serving Host | Unset |
| `HOME` | The operator's | An empty directory, so a Host started without a home named makes its own there |
| `PATH` | The Host's | The Host's, [without the serving Host's own commands](#what-faults-finds-on-its-path) |
| `TMPDIR` | A directory removed after the run | The same |

`GIT_NO_REPLACE_OBJECTS=1`, so that git in a command shows the pinned commit as it is, `LANG` and the Attempt's mark are
the only other variables. A command has 30 minutes. When it ends, runs out of time, its Attempt is cancelled or the subprocess service fails to wait for it, every process that carries the mark is ended
before the step answers ([settlement](#settlement-after-a-restart)), and so is what is left in the range the subprocess
service follows. Then the checkout and its scratch directory, `system-case-<attempt>` under the system temp directory,
are removed; what cannot be removed is reported on stderr and changes no result. A checkout that is still
going on at a cancel, or after 30 minutes, is ended like [that of a Check](#what-a-run-does). After a Host was killed, the next one [removes them](#settlement-after-a-restart). Nothing contains the command: that `measure` only reads, and that `faults` leaves the serving Host alone, is for the review of the case to establish.

The last line of a command's stdout is one JSON object that maps a limit ID to
`{"value": <number>, "source": "<where it was read>"}` or to `{"unknown": "<why it was not measured>"}`. The output of
the step is JSON: the case, commit, window, command and exit status, `failure` with the reason when the command failed as
a whole, `results` with an entry for every limit, and the last 8 Ki characters of each stream. In `results` a limit is `unknown`, with the reason, when the command left it out
or gave anything but a finite number with a source. All of them are when the command failed, ran out of time, left
processes that could not be ended, printed no JSON object on its last line or named a limit the case does not have. Only
the last 64 KiB of stdout are kept: when they do not hold the line break before the last line, that line may have been
cut, and every limit is `unknown` too. None of these fails the step.

A command ended by its own signal is shown as [a Check is](#what-a-run-does): `failure` reads
`ended with exit status 137, as of a command ended by SIGKILL`.

`verdict` returns its verdict and table first: each limit with its value, source and `met`, `broken` or `not measured`.
The text of `report` follows as written, under a line that says a Worker wrote it. A value equal to its bound is met.
When both commands measured a limit, the value that breaks it counts. When one measured it and the other said why it could not, or gave something
that is no measurement, that reason stands beside the source and changes no result. A command failed as a whole when it did not end
with exit status 0 in time, left processes that could not be ended, or its last line could not be used; the verdict then
names it and the reason beside its summary line. The case holds only when every limit is met and neither command failed.
The Work succeeds whatever the table says.

#### What `faults` finds on its `PATH`

The directories of the Host's `PATH` in their order, changed so that `system` and any other command in the home of the
serving Host is not found through them:

| A directory of the `PATH` that | `faults` gets |
| --- | --- |
| Is in that home, or is a link into it | Nothing of it |
| Holds links into that home, as `~/.local/bin` does when `system` is [linked there](../../docs/operations/setup.md#install-the-host) | In its place a directory made for the run, with a link to each of its other entries. A program that looks for files beside the path it was called by, and does not follow the link, finds only those entries: a Python environment's `bin/python` does not find its `pyvenv.cfg` |
| Cannot be listed, or is not there before the command starts | Nothing of it |
| Is any other | The directory itself; a relative one is in the checkout |

A copy of a command of that home, or a script that calls one, is not recognized and stays. So does a link that leads
nowhere when the step starts.

### `checks` config

Every field is optional; a mistake in one stops the row from mounting and names the field.

| Field | Meaning |
| --- | --- |
| `sandbox` | Default `false`. `true` runs the Check [contained](#what-the-containment-enforces), [on macOS](#the-containment-on-macos) by other means; the fields from `readable` to `bwrap` take effect only then. |
| `env` | Extra variables for the Check. It may not set `HOME`, `PATH`, `CI`, `GIT_NO_REPLACE_OBJECTS` or `SYSTEM_ATTEMPT`. |
| `readable` | Absolute paths bound read-only after the hiding. A path that is a Unix socket opens that socket; a socket in a directory named here stays closed. |
| `writable` | Absolute paths bound read-write, for example a package cache, with every socket in them. |
| `network` | Default `true`. `false` gives the Check a network namespace with only `lo`. |
| `hide` | More roots to replace by an empty directory, besides [those always hidden](#what-the-containment-enforces). |
| `bwrap` | The bubblewrap executable of the containment. Default `bwrap`. Refused on macOS. |
| `machines` | [Other machines](#checks-on-other-machines) that take Checks. Default none. Refused on macOS, because a machine takes Checks [only for a Host on Linux](#set-up-a-machine). With `sandbox: true` a Check is [contained there too](#the-sandbox-there). |

## What a run does

1. Makes a scratch directory (`system-check-<attempt>` under the system temp directory, mode 0700), and a linked worktree of the
   subject commit in `<scratch>/work`. `git rev-parse HEAD` there must equal the subject's commit. Every file of the commit is there,
   also where the repository's own checkout is sparse: that one stays as it is, and its patterns do not hold in the worktree. Replacement refs
   (`git replace`) of the repository are not followed, because `rev-parse` does not show them: neither here nor by git in
   the command, as long as that keeps the variable `GIT_NO_REPLACE_OBJECTS`. An abort, or a checkout that takes longer than
   30 minutes, ends git and every process it started that carries the Attempt's mark, such as a filter.
   An abort while git registers the worktree, before its files, is heard when that is done.
2. With `sandbox: true`: builds the policy, and runs `/bin/true` under the same arguments. If `bwrap` is missing or that fails, the run rejects
   and the command never runs unconfined. With `sandbox: false` the same trial is made of the process namespace alone.
   With both, the run rejects too when bubblewrap fails at the run itself, after a trial that worked, or when the script of
   step 3 cannot make its fifo: just before the command that script writes into a file that the runner holds open, and when nothing is in it there
   is no Verdict, and the reason says `the Check was not run`. A command that deletes its scratch directory keeps its result;
   one that empties that file loses it.
3. Runs `/bin/sh -c <check.run>` under `timeout -s INT -k 10 <limit>`, or [`gnutimeout`](#set-up-a-machine) with the same arguments, in a small script that also waits for every
   process holding the output, through a fifo in the scratch directory, inside the containment when the sandbox is on, and else in a
   [process namespace](../runtime/README.md#the-process-namespace) of its own: the Check cannot see or signal a process of
   an Attempt, of another Check or of the Host, and none of them but the Host can reach it. That is no file or network
   containment. The commands of a case (`measure`, `faults`) run in one too; `measure` still reads the serving Host over its socket. The environment is nothing of the Host's, then
   `PATH` (the Host's), `HOME` (`<scratch>/home` with the sandbox on, the operator's otherwise), `LANG`, `CI=1`, `SYSTEM_CHECK_NAME`, `GIT_NO_REPLACE_OBJECTS=1`, the Attempt's mark and the config `env`.
   On Linux the command starts only when `timeout` waits for it, which its state in `/proc` says: a signal that the command
   sends to its own group before that would end `timeout` and not the command. Where that state cannot be read, the command starts at once.
4. Keeps the last 16 KiB of each stream. `timedOut` is true when the backstop (limit + 20 s, at most the 24.8 days that a
   timer of Node lasts) fired or the status is 124.
   A command that ignores the interrupt is killed after 10 s with status 137 and is not `timedOut`
   ([on macOS](#the-limit-on-macos) it is).
   A command ended by its own signal gives the exit status 128 and the signal's number, and no `signal`, as a shell does:
   the reason of the Attempt reads `exit status 137, as of a command ended by SIGKILL`. A command that exits with such a
   status by itself reads the same. `signal` is set only when the signal reached bubblewrap itself.
5. Removes the worktree (and its registration) and the scratch directory, also after a failure or an abort.
   The registration goes too when the command deleted or replaced the scratch directory; that changes no result, and
   [what is in its place](#settlement-after-a-restart) is left and reported on stderr. A file that cannot be deleted, such as
   one that a container wrote as another user, changes no result either: stderr names it, and it
   [stays in the scratch directory](#settlement-after-a-restart). For a Check on another machine the Host's stderr names
   the machine and the scratch directory there, once ([left behind](#left-behind)).
   After a Host was killed, the next one [removes them](#settlement-after-a-restart). With the sandbox off a run puts
   nothing of its own in the operator's `HOME`, however it ends. An abort of
   `request.signal` stops the checkout, the command or the making of a [bundle](#a-check-there) and rejects with the signal's reason. A checkout that fails or a containment that
   cannot be established rejects too: that is no result.

### The limit on macOS

The runner chooses by platform how a Check is held to its limit (`Platform` in `src/checks.ts`). On macOS the script
uses `perl` in place of `timeout`, besides `sh`, `cat`, `rm`, `kill` and `mkfifo`. As on Linux, the Check's
process group gets an interrupt at the limit, what still holds the output 10 s after the command ended is killed, the
output and a status the command gave by itself are kept, and an abort is passed on as an interrupt. It differs in three
points:

- A command that ignores the interrupt is killed after 10 s and has status 124: it is `timedOut`.
- A signal the Check sends to its own process group starts no clock. On Linux `timeout` takes a HUP, INT or TERM for its
  own end, passes it on and kills the command 10 s later.
- After an abort, what ignores the interrupt is killed after 4 s, within the 5 s the subprocess service gives the script,
  because no namespace is counted on to end it.

With `sandbox: true` the script runs in the Check's launchd job under [a profile](#the-containment-on-macos).

## Checks on other machines

`machines` names machines that run Checks for the Host, each with a number of places. A Check goes to the first of them
with a free place, and to the Host's own machine when there is none. Only a pass is taken from there: a Check that does
not pass is run again on the Host's own machine, and that run gives the Verdict ([when it comes back](#when-it-comes-back)). The Host calls out over SSH; the other machine
never calls the Host, listens on no port of its own and holds no queue.

```yaml
- id: checks
  config:
    machines:
      - name: builder                          # what the record of a Check calls it
        ssh: checks@builder.example            # as ssh takes it: user@host, or a name in ~/.ssh/config
        checkout: /home/checks/System          # the checkout of System there
        node: /home/checks/node/bin/node       # its Node
        checks: 4                              # Checks at once there; positive whole number
        readable: [/home/checks/.local/share/git-core]  # optional: paths there that a contained Check may read
```

Every field but `readable` is required; `readable` is a list of absolute paths and takes effect only [with the sandbox on](#the-sandbox-there). The Host reads the row [at its next restart](../host/README.md#edits-while-the-host-serves).
The number of Checks at once is then `checks` of the [`work` row](../work/README.md#config) plus the places elsewhere,
and never more than `checks` of them run on the Host's own machine.

### Set up a machine

1. [Add the machine](../../docs/operations/add-a-machine.md): an account of its own, its key, the pinned host key and the test
   of the connection. Below, `checks@builder.example` stands for the name it has in `~/.ssh/config`, `system-builder` there,
   and `/home/checks` for the account's home, `/home/system` there. Keep every login out of it: with the
   sandbox off a Check can read that user's home.
2. It runs Linux on the same processor architecture as the Host, which then runs Linux too, with `git`, `bwrap`, coreutils and what the Check itself needs.
   There, as on a Host's own Linux machine, a Check is held to its limit by `gnutimeout` where the Check's `PATH` has one, which
   is GNU's on Ubuntu 26.04 beside a `timeout` that is not, and else by `timeout`.
   Its git has the major and minor version of the Host's, and its Node the major version; with another one no Check runs there.
   Compared are the git and the Node that a Check finds: on the Host's machine those on the Host's `PATH`, whichever Node runs
   the Host, and there those on the path below.
3. Clone System there, and in the clone run `PATH=<directory>:$PATH corepack pnpm install --frozen-lockfile`, with the directory
   of the real Node that `node` names, where its `corepack` is too. Move the
   checkout when the Host moves to a release with another protocol; until then its Checks run on the Host's machine and the
   record says so. `PROTOCOL` in `src/protocol.ts` is raised by each change to a request or an answer, to what one means, or to
   how the program runs a Check.
4. Where the machine ends the processes of a user who logs out (`KillUserProcesses=yes` of systemd-logind), run
   `loginctl enable-linger <user>`: a Check goes on after the call that started it.
5. Try it from the Host's user. The answer names the protocol, the platform and the versions of git and Node, and has `unable` when no Check can run there.
   It does not compare them with the Host's machine: hold them against what step 2 asks yourself, with `git --version` and
   `node --version` on the Host's `PATH`.
   With the sandbox on, ask with it, and with the machine's `readable`; leave `sandbox` out otherwise:

   ```sh
   echo '{"request":"hello","protocol":4,"repository":"try","sandbox":{"network":true,"readable":[]}}' |
     ssh -o BatchMode=yes -o StrictHostKeyChecking=yes checks@builder.example \
     /home/checks/node/bin/node /home/checks/System/packages/verification/bin/check-machine.ts
   ```

6. Put the entry on the `checks` row and restart the Host. When a Check has next gone there, its Verdict in
   `system work show --work <id>` has `machine` with the name of the entry, or `returned` [with the reason](#when-it-comes-back).

The Check finds the `PATH` of a command over SSH there, with the real directory of the running Node before it: where `node`
is a symlink, the directory of the file it leads to. So `git` is taken from beside the real `node`, else from the `PATH` of a
command over SSH. A `git` beside a symlink to `node` does not count. A login shell may have another `PATH`:
`ssh checks@builder.example 'command -v git'` shows what is found after the directory of Node.

Two things are left to you there:

- **Processors.** Nothing bounds how many processors a Check uses: `checks` counts Checks only, and a test runner commonly starts
  as many processes as it sees processors. To bound all Checks there together, let `node` on the row name a script, executable and at
  an absolute path, that starts Node on some of them. What a Check starts stays on those, and `nproc` and Node count only
  those:

  ```sh
  #!/bin/sh
  exec taskset -c 0-15 /home/checks/node/bin/node "$@"
  ```

  A limit that the machine's administrator sets on that user, such as `CPUQuota=` on its systemd slice, bounds the
  processor time too, but does not lower the number a test runner counts.
- **The temporary directory.** System removes its own checkout and scratch directory. Whatever the project's tests leave in the
  temporary directory of that machine (`/tmp`, unless the row's `env` sets `TMPDIR`) stays there, from every Check that runs
  with the sandbox off. A contained Check has a `/tmp` of its own, which ends with it.
  Watch its size, and clean it by the machine's own means, such as an age for `/tmp` in `tmpfiles.d`.

To go back, remove the machine's entry, or `machines` with the last one, and restart the Host; `~/.system-checks` on the other machine can then be deleted.
A record that names a machine, or leads to output from one, is not read by a release that does not know the field
([Update and go back](../../docs/operations/setup.md#update-and-go-back)).

### The sandbox there

With `sandbox: true` on the row a Check on another machine runs in [the same containment](#what-the-containment-enforces),
built from the machine it runs on: the hidden directories, the toolchains on `PATH` and the Unix sockets are those of that
machine.

- **Settings.** `sandbox`, `network` and `env` of the row hold there. `readable`, `writable`, `hide` and `bwrap` name paths
  of the Host's machine and are not sent: `bwrap` is the one on the `PATH` there, and `readable` of the entry in `machines`
  opens what [the Check needs](#what-a-repositorys-check-needs-from-the-operator) there. No setting opens a path to write
  there, and none hides more.
- **Hidden there:** the home of the user the Check runs as, with its keys, logins, the checkout of System and
  `~/.system-checks`, the other homes, and `/run`, `/var` and every other directory that is no part of the installed system.
  From that home the Check sees its own checkout and scratch directory, the toolchains on `PATH`, the repository kept there
  for its commit, and `readable`.
- **Not hidden there:** `/usr` and `/etc`, also what `hide` names in them on the Host's machine; every commit in the
  repository kept there, those of other Works on it included; with `network: true` the network of that machine, its
  loopback ports and abstract sockets among it; and the rest of what is [not enforced](#what-the-containment-enforces).
- **Never without it.** `hello` tries the containment there, with the entry's `readable`. Where it fails (no bubblewrap, no
  user namespaces, a path in `readable` that is not there), and where the program is of an earlier protocol, no Check is
  started: it runs contained on the Host's machine and `returned` says why. A containment that fails later is no result either.

### A Check there

Each request is one `ssh` call with one JSON object on stdin and one on stdout.

| Request | What it does |
| --- | --- |
| `hello` | Gives the protocol version, the versions of git and Node, the platform, whether Checks can run there (contained, when the sandbox is on), and the commits it has. First it removes what was [left behind](#left-behind). |
| `start` | Keeps the request and starts the Check, which outlives the connection. Sent again with the same Attempt ID it starts nothing, and after a `stop` of that ID it is refused. |
| `status` | `running`, `done`, `gone` (it ended without a result) or `unknown`. |
| `fetch` | The result, as often as it is asked. |
| `stop` | Marks the Attempt as stopped, ends the Check and removes everything else of the Attempt. May be repeated. Where the mark cannot be written, as on a full disk, it does the rest, tries the mark again, and is refused when that fails too. |

- **What travels.** The commit as a git bundle without what the repository kept there has, a digest that names that
  repository, the Attempt ID, the Check's name, command and limit, the row's `env`, and with the sandbox on the row's `network` and the entry's `readable`; back come the exit and the last 16 KiB of each stream. No
  login, home or variable of the Host goes along ([what `ssh` is given](../work/README.md#calls-to-another-machine)).
  A bundle over the limit there is not sent, and the Check runs on the Host's machine.
  Making the bundle may take 5 minutes, then the Check does not go to that machine.
- **What is checked there.** An Attempt ID that is not a plain name is refused before it is used in a path, and so is a
  bundle that holds another commit than the one asked for. The Check runs through the same `checkRunner`.
- **What is kept there**, in `~/.system-checks`: `attempts/<Attempt ID>` and the checkout in `tmp` until the stop; an empty
  file `stopped/<Attempt ID>` for each stop, so that a start that arrives after its stop is refused; and `repositories`,
  bare repositories that only save sending commits again: they grow with each commit checked, and can be deleted while
  no Check runs.
- **The calls.** Their ssh options are those of [`@system/work/ssh`](../work/README.md#calls-to-another-machine). A call has
  30 s, and a start 1 s more for each 256 KB of its bundle.

### When it comes back

A command that failed or timed out there is run again on the Host's own machine, and that run gives the Verdict. A
failure there may come from a difference between the machines, and it would cost a Work; a real failure costs a second run.

Silence is not a failure. The Host asks again until 120 s after the last answer, on its own monotonic clock. A call begun
before that may finish: a start of a large bundle on a connection that stays open and silent can take its whole time, about
20 minutes for the largest. Then, and
at once when the machine cannot be reached before the start or gives an answer that is not a clean result, the Check runs on the Host's own machine too. It
waits there for a place like every other. An unclean answer is another protocol, platform, git or Node, a refusal, a Check that
could not run, was lost, was ended from outside or runs 300 s past its limit, broken or overlong JSON, and a result of another Check or commit.
Before anything was started, the next machine with a free place is asked first.

After a start the next machine is not asked. A late result is never asked for. The place there
stays taken until the machine confirms the stop, or the limit of the Check and 300 s have passed.

The Check Verdict in `work show` has `machine`, the name on the row, when it ran elsewhere, and `returned`, which names
the machines asked before and why the Check did not end there, for example `builder: the command did not pass there: exit
status 128`. Beside `returned`, `returnedStdout` and `returnedStderr` name the Artifacts with the last 16 KiB of each stream of
that command, kept as the output of every Check is; read one with `system artifact read --artifact <id>`. Compare them with `stdout` and `stderr`, which are of the run
on the Host's machine: a failure that names a missing tool or a path points to a difference between the machines, a test that fails
now and then may fail there and pass here. They are there when the command failed, timed out or was ended from outside, and absent when no
result of this Check came back. When the Check could then not be run on the Host's machine either, there is no Verdict and the
output is not kept. What `ssh` printed goes to the Host's stderr only, because it names addresses.

### Left behind

A machine that is away does not hear the stop, and one that went down in the middle keeps a whole checkout. The program
removes them itself: at the next `hello`, an Attempt whose limit passed more than an hour ago goes with its processes and its
checkout, and a file in `stopped` goes after a day, longer than a call with a start can last. A large checkout may take
longer to remove than the 30 s of that call: then that Check runs on the Host's machine, and the removal goes on. A machine that is asked nothing more keeps what it has.

Files that cannot be deleted there, such as those of another user, change no result. The machine refuses the stop and names them, and the Host
writes that on its stderr once for the Check, `checks: <machine>: Attempt <ID>: files cannot be deleted there and stay in <scratch directory>: <error>`,
though it asks for the stop again. The place there stays taken [as after every stop that is not confirmed](#when-it-comes-back).
Delete them there: the next stop, or a `hello` after the time above, removes the rest.

A stop that is refused because its mark cannot be written has ended and removed the Attempt all the same. The Host asks again until the mark is
there, so that a start still under way is refused, and the place stays taken until then in the same way.

After a restart the Host asks each machine once to stop the Checks of the earlier Host, and then counts all its places
as free. Where a machine did not answer, a Check of the earlier Host may still run beside the new ones, so for up to its
limit there can be more Checks there than `checks`. It writes only in its own checkout and its result is never read.

### What is not covered

- **A false pass.** A test that skips itself, or does less, for want of something the Host's machine has, passes there. The
  versions of git and Node are compared, and no other tool: install there what the Check looks for. What else differs there:
  - The refs. Only the commit and what it reaches is there, under `refs/checks/`: no branch, no tag and no `origin`.
  - The path of the checkout, `~/.system-checks/tmp/<10 characters>/system-check-<the same 10>/work`: 59 characters after the home,
    against 49 in all in the `/tmp` of the Host. A Unix socket's path has at most 107.
  - `LANG`, which is that of a command over SSH there, and the git settings of the user and the machine there.
- **Workers.** This sends only Checks to another machine; [Attempts of Claude Code](../runtime/README.md#an-attempt-on-another-machine) and
  [website turns](../website/README.md#turns-on-another-machine) have settings of their own.

The tests use a stand-in for `ssh` that runs the real program in another home of the same machine. Over a real
SSH connection between two Linux machines, 28 of 29 whole Checks of this repository, run with the sandbox off, passed there, and the other
passed when it ran again on the Host's machine (why it failed there is not known: that trial kept no output); cuts of 30 s and 60 s were ridden out, one of 200 s gave the Check back after 120 s,
and a stop left nothing there.
Not verified: a contained Check over a real SSH connection, and a repository of hundreds of MiB.

## What the containment enforces

With `sandbox: true`:

- The whole file system is read-only. `/dev` and `/proc` are fresh mounts, `/tmp` and `/var/tmp` are private and empty.
- Of the directories in `/`, only those of the installed system stay in view: `/usr`, `/etc`, `/sys`, `/bin`, `/sbin` and
  `/lib*`. Every other one is hidden, that is, an empty tmpfs: `/run` (and so `/var/run`), `/var`, `/home`, `/root`, `/opt`,
  `/srv`, `/mnt`, `/snap` and whatever else the machine has there. Hidden too, wherever they are: the operator's home, the
  Host home, the operator's runtime directory (`XDG_RUNTIME_DIR`) and `hide`. What the Check writes in a hidden directory is
  its own and ends with it.
- After that the Check sees again, read-only: the toolchain directories of `PATH` that lie under a hidden root (of a `.../bin`
  entry the `bin` and the `lib`, `lib64` and `libexec` beside it, [no more](#what-a-repositorys-check-needs-from-the-operator)),
  the repository's git common directory (so `git` works in the linked worktree), the file `/etc/resolv.conf` leads to (often in `/run`; names resolve through it) and `readable`.
- **Unix sockets with a file are closed**, `/run/docker.sock` among them: a read-only mount does not stop a connection, so
  the file is out of view. Where a directory that stays in view or comes back holds a listening socket, the Check gets
  that directory with every other entry and without its sockets, whatever bytes their names hold. A directory that cannot be
  shown so is refused: the Check does not run, and the error names the directory and what to change. That is one the Host's
  user cannot list, one with an entry whose name is not UTF-8, and one that takes the entries beside sockets over 200 in all
  (bubblewrap needed 10 s for 500 on a busy machine). Only a socket that `readable` names itself, or one in `writable`, is open.
- Read-write: the scratch directory (the checkout and the Check's `HOME`) and `writable`.
- Its own PID namespace; it dies with its parent; the working directory is the checkout.

With `sandbox: false` the Check has its own PID namespace, and none of the rest.

Not enforced:

- With `network: true`, the default, the Check shares the machine's network, and a Check that installs dependencies needs that.
  Then these local services stay reachable, and one that acts for whoever connects lets the Check act outside its containment:
  - every TCP and UDP port on the loopback address and on the machine's other addresses, of any user: databases, the
    printing and name services, SSH, web applications, notebooks, development servers and debuggers, a container daemon that
    listens on TCP, and the ports containers publish. `ss -tuln` lists them.
  - every abstract Unix socket, which has no file: some session buses, `multipathd`, `iscsiadm`, an X server, and the locks
    of the Hosts (`@system-host:...`), which a Check can take while that Host is stopped. `ss -xl | grep @` lists them.

  `network: false` closes both, and with them name resolution and every address outside.
- A socket in a directory that stays in view or comes back is found in `/proc/net/unix` when the Check starts, by the address it
  was bound to. Not found there: one bound to a relative path, moved since, made in another network namespace (a container's)
  or made later in a directory that held none. This leaves nothing open under `/run`, `/var` or another hidden root.
- `/usr` and `/etc` are readable. Add secret locations in them to `hide`. Files directly in `/`, such as a swap file or a
  disk image, stay in view, as readable as their mode makes them.
- A named pipe in a directory in view is open: a read-only mount does not stop writing to it, so a service that reads one
  gets what the Check writes.
- A `PATH` entry under a hidden root that is not a `bin`, or is a `bin` directly in a hidden root (`~/bin`), comes back as it
  is, with every file in it.
- A repository whose objects live elsewhere through `objects/info/alternates` is not handled.
- It is bubblewrap, not the DSH Sandbox row. Same user, no seccomp filter, no resource limits (memory, CPU, disk).
- The Check can write to anything in `writable`, and read the whole repository history through the git directory.

### The containment on macOS

macOS has no bubblewrap and starts no sandbox inside another. With `sandbox: true` the Check runs in
[its launchd job](../runtime/README.md#in-place-of-the-namespace-on-macos) under one `sandbox-exec` profile: the rules that hold the signals of
every job, then those that `containRules` writes from the policy. The command `true` is run under the same profile first. When
the profile cannot be applied, then or at the run itself, or a path in `readable` or `writable` is not there, or a hidden path lies in a `writable` one, the run rejects
with `containment is not available`, the command does not run and there is no Verdict. A command that writes a directory could
rename what is in it, and no rule names the hidden path under its new name.

Enforced, on the real path of a file, so also through a symlink:

- **Refused**, to read, write, run or link: every directory in `/` that is not of the installed system, `/Users` and
  `/Volumes` among them; `/private/tmp`, `/private/var/tmp` and `/private/var/folders`, the temporary directories; the operator's
  home, the Host home, the login directory of every Account whose CLI signs in from a file, wherever they are; and `hide`, also
  a path that is made while the Check runs. The preferences (`defaults`) of a hidden home are closed with it. On
  Linux such a directory is empty, here an access fails with `Operation not permitted`.
- **Read again:** the toolchain directories of `PATH` in a hidden one, the repository's git common directory and `readable`. Of
  the directories that lead there, a program can ask for the type, owner and mode, and not list them. A hidden path inside
  a `readable` one stays hidden, unlike on Linux; one named in both is open.
- **Written:** the scratch directory (the checkout, `HOME` and `TMPDIR`), `writable`, and `/dev/null`, `/dev/zero` and what a process has open.
  A hard link to a file outside them is refused, because it would be a second name that can be written.
- **Network:** `network: false` refuses every address, also the loopback one, which on Linux the Check has for itself. Unix
  sockets: only those in the scratch directory and `writable`, one that `readable` names itself, and with `network: true`
  the one that resolves names.
- The Check may not ask another application to open something or send it an Apple event, may not attach a debugger to a process
  that is not its own, and may not run `top`.

There is no private `/tmp`, so `TMPDIR` is `<scratch>/tmp`, unless `env` sets another. `mktemp` without a template does not
read `TMPDIR` on macOS and is refused; a script writes `mktemp "$TMPDIR/x.XXXXXX"`.
The path is long, and the address of a Unix socket has room for about 100 bytes: a Check that listens on a socket in `TMPDIR` names
it by a relative path, or is given a short directory in `writable`.

Not enforced:

- **Every process of the machine and its environment can be seen**: no rule stops a command from reading the environment of
  another process of the same user (`sysctl` `kern.procargs2`). So keep tokens out of the environment of your programs, and turn
  the sandbox of the `claude-code` row on too: with it off, an Account's token stands in the environment of its CLI.
- `/System`, `/Library`, `/Applications`, `/usr`, `/opt` and the rest of `/private`, `/etc` among it, are readable. Add secret
  locations in them to `hide`.
- The `configDir` of a Claude Code Account with a `tokenRef` stays readable where it is outside every directory above. Its token is in the
  Host home and so refused; name the directory in `hide` when it holds a login too.
- With `network: true` the Check shares the machine's network, every port on the loopback address among it.
- System services that a program asks by a Mach message, the Keychain among them, are not closed. What they give a Check is not known.
- Shared memory of the same user's other programs, and the files directly in `/`, are open.
- No resource limits, as on Linux.

**No sandbox and no launchd job inside.** A second `sandbox-exec` fails with `sandbox_apply: Operation not permitted`, and
`launchctl` is refused. A Check that makes either, as this repository's own tests do on macOS, cannot run contained there: leave
`sandbox` off for it. A pseudo-terminal cannot be opened either.

Tried on GitHub's macOS 15 and 26 on 2026-12-23, with profiles written by hand: one profile limits reads and writes, also through
symlinks, and the network; `launchctl` from inside is refused; so is a second sandbox; and the environment of another process
is read whatever the rules. A rule for a wider class of operations does not go over an earlier one for a narrower class in it:
after `(deny file-write*)`, `(allow file* ...)` allows no write. A command that wrote a directory took a login out of it by a rename,
and `lldb` attached to a process outside until a rule refused it.

The profile that `containRules` writes, and a Check in its job under it, passed the tests there on 2026-12-24: reads of three
secrets, a write, a hard link and a connection were refused, and what is opened was read and written. On Linux the
rules are read by the tests (`allows` in `tests/support/`), and a Check runs in a job of stand-ins that enforce nothing.
**Not tried:** the Check of a real project on a Mac.

## What a repository's Check needs from the operator

A Check that uses more than the system directories, its checkout and the toolchains on `PATH` needs it opened in `readable`:

| The Check uses | Open |
| --- | --- |
| Data or a tool outside `/usr` that `PATH` does not name | Its directory, for example `/mnt/<data>`, `/opt/<product>`, `/nix/store` |
| State of an installed package | Its directory in `/var/lib`, for example `/var/lib/texmf` for TeX |
| A tool on `PATH` that reads files beside its `bin`, `lib`, `lib64` and `libexec` | Those, as absolute paths: `~/.local/share/git-core`, `pkg` and `src` of a Go installation, `pyvenv.cfg` of a Python environment. Not the whole directory where the tool keeps a login file in it, as `~/.cargo/credentials.toml` |
| A service with a Unix socket | The socket's own path, as the Check connects to it. Whoever reaches the container daemon's socket controls the machine: opening it ends the containment |

**Files of Git LFS.** A Check finds such a file as its pointer, unless its command fetches the content, and the Host's push
runs [no `pre-push` hook](../git/README.md#hooks-and-signing), by which Git LFS uploads, so new content does not reach the
remote. Do not give a `development` Work a change of files with the filter `lfs`.

This repository's Check, `corepack pnpm install --frozen-lockfile && node --run check`, passes with this config on a
machine whose `git` is installed in `~/.local`:

```yaml
- id: checks
  name: '@system/verification/checks'
  config:
    sandbox: true
    readable: [/home/<operator>/.local/share/git-core]
```

The path holds the repository templates of that `git`. Without it tests that write a hook into a new repository fail. A `git`
installed in `/usr` has its templates in view and needs no `readable`; that was not run.

With `sandbox: true` the Check's `HOME` is empty and new on every run, so a package manager downloads everything each
time; otherwise it is the operator's. Give a contained Check a persistent cache with `writable` and `env`. Make the directory first, for yourself alone: `mkdir -m 700 ~/.system-check-cache`.

```yaml
- id: checks
  name: '@system/verification/checks'
  config:
    sandbox: true
    writable: [/home/<operator>/.system-check-cache]
    env:
      npm_config_store_dir: /home/<operator>/.system-check-cache/store
      COREPACK_HOME: /home/<operator>/.system-check-cache/corepack
```

The cache is shared by every Check that gets it, so it is a path from one Check to the next: give it only to repositories
that trust each other. It may hold downloads, such as the stores of package managers, and never build output, which another checkout made.

## Use and tests

```sh
node --test packages/verification/tests/*.test.ts     # about three minutes
node --run typecheck
```

The tests of the macOS script run on Linux too: they give the runner the platform and stand in for bubblewrap with a
command that makes no namespace. Those of its containment use the stand-ins of `packages/work/tests/fixtures/macos`, and on a Mac the
real programs: there the first of them also expects each access to be refused. Tests that need the containment, `/proc` or `timeout` are skipped elsewhere.

The tests use `/var/tmp` for directories that must lie outside the Check's private `/tmp`, a `TMPDIR` of
their own, and `python3` for a socket whose name is not UTF-8. They connect to `/run/docker.sock` where it exists, and send nothing.

## Verified

On bubblewrap 0.4.0 (`/usr/bin/bwrap`, unprivileged user namespaces), Linux 5.4, git 2.55, Node 24.22.3: the suite, a citation
step that ran when the Host was killed included, and this repository's own Check under the containment, with the config
[above](#what-a-repositorys-check-needs-from-the-operator) and an empty home. The tests that start `bwrap` themselves passed in
it, so bubblewrap inside bubblewrap works there.

Not verified: other bubblewrap versions, other kernels, a setuid bubblewrap, a Check that uses a display server or Docker.
The macOS script was run on Linux with `dash` and `bash --posix` 5.0 as the shell, and by its tests on GitHub's macOS 15 and 26.

## Settlement after a restart

How the processes an Attempt left are ended is in [`work`](../work/README.md#slots-ownership-and-restart). Of a citation step only the
program that reads a PDF carries the Attempt's mark: the fetches and the thread for a long page are
part of the Host's process and end with it, and the step leaves no file.

Once the processes of an Attempt of a Check or a case are confirmed gone, its `settle` also removes the checkout, its
registration in the repository, and the scratch directory, which is named by the Attempt, so that no other Attempt's is
touched. What cannot be removed is reported on stderr and does not keep the Attempt. When files of the checkout cannot be
deleted, the registration is removed all the same, and they stay in the scratch directory under `left-<random>`.

A command can write in its scratch directory, so no file there says where the Host runs git: `repository` is the one the
Work records, passed by the Work Controller. Without it the directory is removed and no git runs. Removals in one repository
[take turns](../git/README.md#calls-that-read-every-registration). Before it deletes the files the removal gives
their owner write access with `chmod -R`, in a process of its own, so that the Host goes on meanwhile. After 5 minutes that is ended, and
the removal goes on with what is still closed to it. In its turn git has 30 seconds to
remove the registration; when it fails or takes longer, that is reported and the rest is removed. The registration goes
also when the scratch directory is gone, or goes while the removal waits for its turn, and when the Host was killed between the registration and the files. Anything in its place but a directory of the Host's own user, such as a link, is
left as it is and reported. It is renamed to `system-left-<random>` while git runs, because git would delete a checkout
behind a link; when it cannot be renamed, no git runs and the registration stays. When it cannot be renamed back, the report
names the path it stays at. A name that goes, or is taken by something else, while git runs changes no result either.

On Linux the removal holds the scratch directory open and reaches it through `/proc/self/fd`, so where a process puts a link
in its place meanwhile, what the link leads to keeps its files and modes, but for [the window of git](#known-limits), and
what the Attempt left is emptied wherever it was moved. **Where the system has no `/proc/self/fd`, as on macOS, the removal goes by the name**: a link that is already there is
not followed, but one that takes the place of the directory after the removal looked at it is, and files behind it
can be deleted and their modes changed.

The directory is `system-check-<attempt>` or `system-case-<attempt>`. Where that is longer than the 255 bytes a file name may
have, the SHA-256 of the Attempt ID stands for the ID: `printf %s <ID> | sha256sum`.

### Known limits

What the mark does not find is in [`work`](../work/README.md#slots-ownership-and-restart).
Only the scratch directory itself is held open during its removal: a directory in it is reached by name, so one that a live
process replaces by a link at the moment it is emptied can still be followed.
Git goes by the name of the checkout, which the removal looks at for the last time just before git starts: where a live
process puts a link there after that look and before git is done, git can delete a checkout it finds behind the link.
A scratch directory is looked for under the system temp directory of the settling Host: one left by a Host with another
`TMPDIR` stays. [macOS](../runtime/README.md#in-place-of-the-namespace-on-macos) has limits of its own.
