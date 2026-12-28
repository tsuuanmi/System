---
summary: What each state of a citation check means, and what to do with a quotation that was not confirmed
related: ["[[docs/operations/ask-for-research]]", "[[packages/verification/docs/citations]]", "[[packages/verification/docs/open-a-page]]"]
---
# Read a citation check

A check says for each quotation whether its words are on the page it names, not whether the claim follows. You need the result of a `research` or `attest` Work ([ask for one](ask-for-research.md)).

## Where it stands

| Workflow | Read |
| --- | --- |
| `research` | The block at the end of the result: the Work succeeds whatever its last check finds. The quotations of its reports that were not opened are in the blocks of the steps `reports-<n>.citations`, and can also be in the block of the final result |
| `attest` | It fails when a quotation is not found. `reason` gives the counts and names only the first one not found. The output of the step `attest` keeps the text, without states. When `reason` counts more as `not found` or `not opened`, every other quotation is unconfirmed until you open it |

In a block, a quotation without a source is only counted, and a `not opened` line gives the address: find the words in the report by it.

## What to do with each state

| State | Meaning | What to do |
| --- | --- | --- |
| `found` | The words are on the page | Judge that the passage supports the claim, then use it with its link |
| `not opened`: `quotation limit`, `address limit` | The text had more than the check reads; the page was not tried | Open the page yourself and look for the words, or mark the claim as unconfirmed |
| `not opened`: a reason that is in no other row, such as `HTTP 403`, `browser check`, `timed out`, `not text` | The checker got no readable page; a browser or client often can | The same |
| `not opened`: `words not in the text of the PDF` | The PDF was read, and its text lacks a passage: the PDF shows it otherwise, as in a table, or does not hold it | Open the PDF and look for the words before you use the claim |
| `not opened`: `HTTP 202`, `no page text`, `needs JavaScript`, `leads on to another page`, `still loading`, `redirected to the home page …`, `search limit`, and `page too complex` for a JSON page | The page was read, but that cannot prove the words absent | Open the page and look for the words before you use the claim |
| `not opened`: `not public`, `credentials in address` | The address is not a public one, or holds a login | Do not open it yourself either; mark the claim as unconfirmed |
| `not found` | The page opened without these words | Drop only what rests on this quotation, not the report |
| without a source | No address to check | The same |

A finding copied into a document takes its link and its state along. [Open a page](../../packages/verification/docs/open-a-page.md) explains each reason.
