# Context tests

`context.test.ts` covers full/compact/preview behavior, complete records, Unicode paging, stored bytes integrity, missing source, save failure, bad input bounds and non-roundtrippable text. It uses a strict fake of `putBytes`/`readBytes`; a future runtime integration needs a real Artifact/Host smoke test before it can be enabled.
