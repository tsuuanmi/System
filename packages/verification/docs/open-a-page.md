---
summary: How the citation check fetches a page and turns it into text, its limits, and what each reason means
covers: [packages/verification/src/citations.ts, packages/verification/src/page-text.ts, packages/verification/src/pdf-text.ts]
related: ["[[packages/verification/docs/citations]]", "[[packages/verification/docs/match-a-quotation]]"]
---
# Open a page

Part of [verification](../README.md). Code: `src/citations.ts`, `src/page-text.ts`, `src/pdf-text.ts`. A page that is not opened does not fail the step: its quotations count as not opened.

## The request

- One GET for each address in a run, with no retry and no cache between runs. `System-citations/1` asks, with no cookie and no login. An address that holds credentials is refused.
- **Only public addresses.** Before each connection, and after each of at most five redirects, every resolved address must be public, in IPv4 and IPv6. The connection goes to the address that was checked.
- Text, JSON and PDF are accepted, and no encoded body.

| Limit | |
| --- | --- |
| Download, with redirects | 20 seconds, 8 MiB |
| Turning a long page into text | 20 seconds, 4 MiB of stack, 1,024 MiB of heap |
| Turning a PDF into text | 20 seconds, 1 GiB of address space a process, 8 MiB of text |

A page over 65,536 characters is read in a thread of its own, so the Host goes on. A shorter one can hold the Host for up to half a second. **Do not lower the heap limit**: V8 can end the whole process when a thread runs out, as it did with 512 MiB in 1 of 5 runs of a hungry page. A heap flag on the command of the Host, such as `--max-old-space-size`, replaces the limit.

## The text

- **Encoding.** UTF-8, whatever the page declares, when that breaks few characters. Else the `charset` of the `content-type` header, else the one a `meta` element names in the first 1,024 bytes, else UTF-8.
- **HTML.** The text of the `body`, and as texts of their own the titles and the `meta` elements named `description`. The machine-readable source of a formula (`annotation`) is left out.
- **XML.** The page with its entities decoded and its tags kept.
- **JSON.** The page as served, and each string in it decoded.
- **PDF.** What `pdftotext` of Poppler gives. The program is contained by bubblewrap: no network, no home, nothing to write to. A PDF can prove words found, never absent, because its text can lack words of a table or a formula.

## Not opened

| Reason | It means |
| --- | --- |
| `timed out` | The download took over 20 seconds |
| `page too complex` | The page needs more time, stack or memory than the limits give; often very deep nesting |
| `no PDF reader` | `pdftotext` is not on the `PATH` of the Host, or it or bubblewrap cannot start |
| `unreadable PDF` | It gave no text, failed or passed a limit. A scan or a password does this |
| `browser check` | A page of Cloudflare or Incapsula that tests the browser. The check does not try to pass it |
| `search limit` | The [bound on searches](match-a-quotation.md#limits) was reached before this passage was decided |
| HTTP errors, size, content type, address, redirect | As the short reason says |

## Opened, but it proves nothing absent

Words that are on such a page are found. Words that are not count as not opened:

| Reason | The page |
| --- | --- |
| `HTTP 202` | Was accepted, not finished |
| `no page text` | Holds only a script, for example |
| `needs JavaScript` | Has at most 300 characters and asks for JavaScript, or shows text only without it |
| `still loading` | Has at most 300 characters, a script that a browser runs, and only a loading notice |
| `leads on to another page` | Has at most 300 characters and a `meta` refresh to another address, which is not followed |
| `redirected to the home page <address>` | Is the home page, reached from another path |
| `words not in the text of the PDF`, `page too complex` for JSON | See above |

After any other redirect the `not found` line names the final address. Both are written without the query, which can hold a token.
