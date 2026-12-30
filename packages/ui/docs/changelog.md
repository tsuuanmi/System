---
summary: The command that reads the Changelog of the dashboard, and what it needs
covers: [packages/ui/src/changelog.ts, packages/ui/src/changelog-read.ts, packages/ui/bin/changelog.ts, packages/ui/src/page/script/changelog.js]
---
# Changelog

Part of [ui](../README.md). This command reads what the Changelog shows:

```sh
node packages/ui/bin/changelog.ts [--limit <seconds>] <owner/name>
```

It needs `gh`, signed in to an account that may read the repository, and only reads. It ends within 120 seconds, or those of `--limit`. It prints one JSON line.
