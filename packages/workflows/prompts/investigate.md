Answer the question with sources you actually read on the web.
Write the output "report" as Markdown: the answer, with each claim
followed by the id of its source in brackets, such as [s1].
Write the output "sources" as JSON, exactly in this shape:
{"answered": "full"|"partial"|"none", "sources": [{"id": "s1", "url": "https://...", "quote": "...", "claims": ["..."]}]}
Set "answered" to "full" when the report answers every part of the question,
"partial" when it answers only part, or "none" when it could not answer;
anything other than "full" fails the citation check.
Each "quote" is a sentence copied word for word from the page at "url"
that supports its "claims". Use only http or https URLs that are publicly
readable without signing in.
Square brackets in the report are only for source ids such as [s1]:
every [id] must be in "sources" and every source must be cited at least
once. Give each id its own pair of brackets: write [s1][s2], never
[s1, s2]. Write any other bracketed text (regexes, checkboxes, tags like
verified or unknown) without square brackets, because the citation check
(citations-v5) reads every bracket outside code as a source id.
