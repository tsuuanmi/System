# patches

Minimal fixes to pinned dependencies, applied by pnpm (`patchedDependencies`
in [pnpm-workspace.yaml](../pnpm-workspace.yaml)) on every install.

- `@deepseek-ai__dsh-storage-sqlite@0.2.2-rc.5.patch` — sets
  `PRAGMA busy_timeout = 60000` on DSH's SQLite connection. Without it, every
  `system` command boots a host that opens and writes the same store, and a
  second writer fails at once with "database is locked": a concurrent
  `system doctor` could kill a host running Work (packages/testing/smoke/concurrency.test.ts;
  the M6 takeover anomaly in the [MVP-0 plan](https://github.com/tsuuanmi/System/blob/709942819e56c57452bf72c2db019c845fca1d74/PLAN.md)).
  The same patch fixes two races when several processes find the store
  missing and create it together: the switch to WAL is retried (SQLite
  answers it "database is locked" without consulting the busy timeout), and a
  unit's version row is inserted with `INSERT OR IGNORE` and read back instead
  of failing with `UNIQUE constraint failed: units.name`. Drop the patch when
  DSH fixes these itself (upstream discussion deepseek-ai/deepseek-harness#718).
  Still needed on rc.5: the tarball has no `busy_timeout` and no `INSERT OR IGNORE`.
- `@deepseek-ai__dsh@0.2.2-rc.5.patch` — every DSH boot rewrote
  `profiles/<name>/cordis.yml` (truncate, then write), so a host booting
  alongside could read it empty and fail ("config file must be a top-level
  array"; seen once in `packages/testing/smoke/concurrency.test.ts`). It is now written only
  when it differs, and then atomically. The test that a boot leaves the file
  untouched was red before. Drop the patch when DSH does the same. Still needed
  on rc.5: `profile-boot-QhDEDXsF.js` still calls `writeFileSync` in two places
  (the patch also adds `readFileSync` to the file's `node:fs` import).

- `@deepseek-ai__dsh-app-boot@0.2.2-rc.5.patch` — a profile patch entry's
  `config` replaced the bundle's whole, so changing one agent account meant
  sending every account again, and a mistake registered none. It is now
  merged (`mergeConfig`): objects as JSON Merge Patch (RFC 7386), lists of
  objects keyed by `ref` or `id` item by item, as Kubernetes' strategic merge
  patch (`$patch: delete`, `$patch: replace`). Other fields of an entry
  (`disabled`, `name`) are still set whole. Tests:
  `packages/bundle/tests/patch-merge.test.ts`, red before. Keep it until DSH
  merges config itself (to raise in DSH's Discussions).
  Still needed on rc.5: it has no merge.

- `@deepseek-ai__dsh-sandbox-local@0.2.2-rc.5.patch` — the Sandbox's policy
  (`SandboxPolicy`) names writable roots only, so an Attempt could not hide its
  Account state or pin a git directory's `config` and `hooks/`. The policy also
  takes `hiddenRoots` (`--tmpfs`), `readOnlyRoots` (`--ro-bind`, a file or a
  directory) and `writableFiles` (`--bind` of a file), mounted in that order:
  hidden, writable roots, read-only, writable files (a later mount may lie
  inside an earlier one). A bad entry (relative, NUL, missing) throws instead of
  being dropped. The bwrap probe exercises the new mount types. Only bwrap can
  hide a path: a runner that cannot (Landlock, Seatbelt) reports
  `enforcement: 'partial'` when these fields are used. Its Config also names the sockets a confined process may reach
  ([ADR-0023](../docs/decisions/ADR-0023-the-sandbox-is-dshs-sandbox-local-with-a-local-patch.md) decision 5): the
  session bus, the gpg-agent and the Docker daemon are hidden unless `allowSockets` (default empty) lists
  `session-bus`, `gpg-agent` or `docker`; it takes effect when the Host starts, and an allowance grants that name's
  socket nodes only. Addresses are discovered at each `confine` from `DBUS_SESSION_BUS_ADDRESS` and
  `XDG_RUNTIME_DIR`, `gpgconf --list-dirs`, and `DOCKER_HOST`, `docker context inspect` and `XDG_RUNTIME_DIR`
  (`sessionBusAddress`, `gpgAgentSockets` and `dockerEndpoints` add explicit ones; `discoveryTimeoutMs` bounds the
  two commands). Unknown names and malformed endpoints are refused when the Host starts. Example, in the profile's
  `cordis.patch.yml`: `- id: sandbox-local` with `config: { allowSockets: [gpg-agent] }`. Tests:
  `packages/bundle/tests/sandbox-patch.test.ts` and, through a real Host,
  `packages/testing/smoke/sandbox-row.test.ts`, red on the unpatched package.
  Drop it when DSH's policy has these fields itself. Still needed on rc.5: the
  policy has only `workspaceRoot` and `writableRoots`.

- `patchright-core@1.63.0.patch` — a new page's constructor (`CRPage`, `lib/coreBundle.js`) calls
  `setRequestInterception(true)` and neither awaits nor catches it, so a Chrome that ends while that call is on
  its way leaves a rejection nobody awaits ("Protocol error (Network.setCacheDisabled): … session closed"). DSH
  ends the process on one, so the Host would stop with a Chrome that died just after a tab opened. The patch
  adds the `.catch` the package's own `updateRequestInterception` has. Test:
  `packages/runtime-web/tests/session.test.ts` "a Chrome that dies under two tabs fails both…", which failed with
  that error in GitHub runs 47647863676 and 47666810015 (Item webflaky-1, whose first fix changed the session and
  not this). It is red on the unpatched package whenever the test has one processor
  (`taskset -c 0 node --test …`: 25 runs of 25, and none of 25 with the patch); every step of the session
  succeeds in both. Drop the patch when patchright catches the call itself (not raised upstream yet).

## Upgrading DSH

When the pinned DSH version changes, each patch above is re-made for the new
version (`pnpm patch <package>@<version>`, apply the old hunks, `pnpm patch-commit`),
or dropped where DSH now does it. Then:

1. Re-apply the sandbox patch and run `packages/runtime-cli/tests/sandbox.test.ts`
   and `packages/bundle/tests/sandbox-patch.test.ts`.
2. Run the tests named under the other patches above.

## Overrides

Transitive dependencies pinned by DSH at a vulnerable version are raised with
`overrides` in [pnpm-workspace.yaml](../pnpm-workspace.yaml), each scoped to
the vulnerable range so a newer resolution is never downgraded.

- `undici` `>=8.0.0 <8.12.2` → `8.12.2` — DoS, TLS validation bypass and cache
  poisoning (Dependabot).
- `@modelcontextprotocol/client` `>=2.0.0 <2.3.0` → `2.3.0` — medium alert
  (Dependabot).
- `fflate` `>=0.8.0 <0.8.3` → `0.8.3` — `unzipSync` loops forever on a
  malformed ZIP64 archive (GHSA-px8p-9vwx-vf98, moderate; `pnpm audit`, not yet
  a Dependabot alert). It comes in through DSH's office skills, which the
  `system` profile does not mount. Kept on rc.5: some DSH packages pin
  `fflate` `0.8.2` exactly.

`zod` needs no override since rc.5: DSH depends on 4.6.6 itself and the lockfile
holds one zod.

Drop an override when DSH depends on a patched version itself.
