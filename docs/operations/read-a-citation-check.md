---
summary: What to do with each state of a citation check
related: ["[[docs/operations/ask-for-research]]", "[[packages/verification/docs/citations]]"]
---
# Read a citation check

A check says for each quotation whether its words are on the page it names, not whether the claim follows.

- **`research`** succeeds whatever its last check finds: read the block at the end of the result. Quotations of its reports that were not opened are in the blocks of the steps `reports-<n>.citations`.
- **`attest`** fails when a quotation is not found. `reason` names only the first one: when it counts more as `not found` or `not opened`, every other quotation is unconfirmed until you open it.

| State | Do |
| --- | --- |
| `found` | Judge that the passage supports the claim, then use it with its link |
| `not opened`: `not public`, `credentials in address` | Do not open the address yourself either; mark the claim as unconfirmed |
| `not opened`: any other reason | The check could not prove the words absent. Open the page and look for them, or mark the claim as unconfirmed |
| `not found`, or without a source | Drop only what rests on this quotation, not the report |

A finding copied into a document takes its link and its state along. [Open a page](../../packages/verification/docs/open-a-page.md) explains each reason.
