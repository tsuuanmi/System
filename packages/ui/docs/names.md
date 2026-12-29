---
summary: The file that gives an Account a label, an email and its limit resets
covers: [packages/ui/src/names.ts]
---
# Names of Accounts

Part of [ui](../README.md). The names file is JSON, by Account ref: the setting `names`, or the file of `--names`. An edit shows without a restart.

```json
{"<provider>/3": {"label": "Night work", "email": "someone@example.com", "resets": [{"name": "Full reset", "until": "2026-01-15T08:00:00Z"}]}}
```

| Key, each optional | What it holds |
| --- | --- |
| `label` | At most 40 characters, shown in place of the ref |
| `email` | Shown where the Account is open, and in the list of those that no command signs in |
| `resets` | The free limit resets you know of, at most 20. A quota reading that tells of resets replaces them |

With a mistake in it the file is left out whole, and System says why. A label must not be used twice or have the form of another ref.

**It is for you alone:** mode 0600, outside any repository. [Whoever can reach the page](who-can-reach-it.md) can read its emails, so on a shared machine use `--names` with a port only on Linux and with `--allow`. A backup [does not hold](../../host/README.md#the-host-home) the file of the row.

## Save a label on the page

The dialog of an Account has the field "Label"; an empty one removes the label. Nothing is saved while the file is refused or when it changed meanwhile. A save that was killed can leave a `<file>.<hex>.tmp` beside it, with the emails in it: delete that.
