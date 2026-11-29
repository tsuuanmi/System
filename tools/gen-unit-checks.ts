/**
 * Shim (Item ckt-11): the generated `unit-<package>` checks are retired; `unit` runs tools/unit-affected.ts. A `tools` check pinned from a base
 * before ckt-11 still runs `node tools/gen-unit-checks.ts --check`, so this file stays and exits 0. Item ckt-12 deletes it after the release holding ckt-11.
 */
console.log('tools/gen-unit-checks.ts: retired by ckt-11 (the `unit` check runs tools/unit-affected.ts); nothing to check')
