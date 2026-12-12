# Tests

- [patch-merge.test.ts](patch-merge.test.ts) — the profile's own patch
  changes the bundle's config through DSH's `composeEntries`: an account
  changed, added or removed by `ref`, a scalar replaced, a field removed by
  `null`, `$patch: replace`, and other rows untouched.
- [bundle-deps.test.ts](bundle-deps.test.ts) — the bundle may depend on `@system/testing`
  (a DSH profile resolves plugins only from its bundle's dependencies), but none of
  its rows is on in the shipped composition.
- [config-descriptions.test.ts](config-descriptions.test.ts) — every field of every
  System row's `Config` schema in `cordis.patch.yml` carries a `.description()`.
- [roles.test.ts](roles.test.ts) — the Roles the shipped Accounts hold.
- [sandbox-patch.test.ts](sandbox-patch.test.ts) — the local patch of `@deepseek-ai/dsh-sandbox-local`
  ([patches](../../../patches/README.md)): hidden, read-only and writable-file mounts, and socket discovery.
- [dsh-doc-skill.test.ts](dsh-doc-skill.test.ts) — `.agents/skills/dsh-doc/` is a copy of the DSH preset's skill
  at the pinned DSH version.
