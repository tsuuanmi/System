---
summary: The file that gives an Account a label, an email and its limit resets, and how the page saves a label
covers: [packages/ui/src/names.ts]
related: ["[[packages/ui/docs/what-it-shows]]", "[[packages/host/README]]"]
---
# Names of Accounts

Part of [ui](../README.md). The names file is JSON, by Account ref: `ui/names.json` of the Host home for the page of the row, or the setting `names`; else the file of `--names`. The row makes it as `{}` where there is none.

```json
{"claude-code/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-12-25T07:59:00Z"}]}}
```

| Key | What it holds |
| --- | --- |
| `label` | At most 40 characters, shown in place of the ref |
| `email` | Shown in the dialog of the Account and in the list of website Accounts |
| `resets` | The free limit resets you know of, at most 20, each with `name` (else "Limit reset") and `until`, a time with `Z` or an offset (else "expiry not known"). A quota reading that tells of resets, or that none is left, replaces them |

Every key is optional. An edit shows without a restart. A ref that is no Account of System changes no text of the page.

**What is refused.** The file is left out whole, and System says why with the number of the entry and nothing that the file holds, when it:

- cannot be read, is over 1 MiB, or is no UTF-8 or JSON;
- holds a key twice, or a wrong or unknown field;
- has a label that shows nothing, that two entries have, or that has the form `name/number` of another ref: a label must never hide which Account is meant.

**It is for you alone:** mode 0600, outside any repository. [Whoever can reach the page](who-can-reach-it.md) can read its emails, so on a shared machine use `--names` with a port only on Linux and with `--allow`. A backup [does not hold](../../host/README.md#the-host-home) the file of the row.

## Save a label on the page

The dialog of an Account has the field "Label" with Save; an empty one removes the label. The page writes nothing else of the file. Refused are a label that breaks a rule above, a ref that is no Account, and any save while the file is refused, or when it was changed since the save read it.

The file is read again at each save and replaced in one step, at mode 0600, laid out anew. A link stays a link. A save that was killed halfway can leave a `<file>.<hex>.tmp` beside it, with the emails in it: delete that.
