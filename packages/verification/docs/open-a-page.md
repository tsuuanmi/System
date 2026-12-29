---
summary: How the citation check opens a page, and why it did not
covers: [packages/verification/src/citations.ts, packages/verification/src/page-text.ts, packages/verification/src/pdf-text.ts]
related: ["[[packages/verification/docs/citations]]"]
---
# Open a page

Part of [verification](../README.md). A page that is not opened does not fail the step: its quotations count as not opened.

## The request

- One GET for each address in a run, with no retry, cookie or login. An address that holds credentials is refused.
- **Only public addresses.** Before each connection, and after each of at most five redirects, every resolved address must be public, in IPv4 and IPv6, and the connection goes to the one that was checked.

The limits: 20 seconds and 8 MiB for the download; 20 seconds, 4 MiB of stack and 1,024 MiB of heap to turn a long page into text; 20 seconds, 1 GiB of address space a process and 8 MiB of text for a PDF.

**Do not lower the heap limit**: a thread that runs out of heap can end the whole Host. A heap flag on the command of the Host, such as `--max-old-space-size`, replaces the limit.

## The text

Only HTTP and HTTPS are opened, and only text, JSON and PDF. A body with a content encoding other than `identity` is not.

A page is read as UTF-8 when that breaks few characters, else as it declares.

A PDF is read by `pdftotext`, contained by bubblewrap: no network, no home, nothing to write to. It can prove words found, never absent, because its text can lack words of a table or a formula.

## Not opened

- `page too complex`: it needs more time, stack or memory than the limits give.
- `no PDF reader`: `pdftotext` is not on the `PATH` of the Host, or it or bubblewrap cannot start.
- `unreadable PDF`: it gave no text, as with a scan or a password, or passed a limit.
- `browser check`: the page tests the browser.
- `search limit`: the [bound on searches](citations.md#when-words-count-as-found) was reached first.

## Opened, but it proves nothing absent

Words that are on such a page are found. Words that are not count as not opened:

- `HTTP 202`, `no page text`: the page holds no text yet;
- `needs JavaScript` and `still loading`: it shows its text only in a browser;
- `leads on to another page`: it sends the browser to another address, which is not followed;
- `redirected to the home page <address>`: it is not the page that was asked for;
- `words not in the text of the PDF`, and `page too complex` for JSON: it may have been read only in part.

Addresses after a redirect are written without the query, which can hold a token.
