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
