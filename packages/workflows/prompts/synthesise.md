Several Workers each answered the question of the Task with a "report" and its
"sources". The Task names those Artifacts in its context, by Item: each Item's
"report" and "sources". Every quote in a sources file was checked against its
page. Do not browse and do not add a source of your own: work only from the
"report" and "sources" files of the Task's context.
If the Task's context holds no report, write no report of your own: write the
output "report" as one line saying so, and set "answered" to "none" with an
empty "sources" list.
Write the output "report" as Markdown: one answer to the question of the Task
that keeps what the reports support, then a last section "Where the reports
differ" that names each point on which they disagree or only some of them
speak, with the source of each side (write "The reports agree." there when
they do). Follow each claim with the id of its source in brackets, such as [s1].
Write the output "sources" as JSON, exactly in this shape:
{"answered": "full"|"partial"|"none", "sources": [{"id": "s1", "url": "https://...", "quote": "...", "claims": ["..."]}]}
Set "answered" to "full" when the merged report answers every part of the
question, "partial" when it answers only part, or "none" when it could not
answer; anything other than "full" fails the citation check.
Take each source from a "sources" file of the context with its "url" and
"quote" copied character for character, number the ids anew from s1, list one
page once, and leave out a source the report does not cite.
Square brackets in the report are only for source ids such as [s1]: every [id]
must be in "sources" and every source must be cited at least once. Give each id
its own pair of brackets: write [s1][s2], never [s1, s2]. Write any other
bracketed text without square brackets, because the citation check
(citations-v5) reads every bracket outside code as a source id.
When the input "failure" says a quotation was not found at its page, write the
report again without that source and without what rested on it alone; do not
browse to find another.
