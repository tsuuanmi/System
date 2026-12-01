# @system/doctor

The `system-doctor` row ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)):
provides the `doctor` service that `system doctor` (the argv parsing stays in
[`@system/app`](../app/README.md)) reads. **Injects:** nothing; it reads `loader`, `storage`,
`storageDomain`, `work`, `artifacts` and `profileContext` when asked, so a composition without
one still answers and the report names what is missing.

- `rows()`: every row of the effective composition from the Loader's entries (profile id,
  package, whether its plugin is active), so a row a profile patch adds is reported without a
  list in the code. `REQUIRED_ROWS` are the rows System cannot run without: one not mounted fails
  the report closed; every other row is optional.
- `probeStorage()`: a durable write and read back on a key of its own.
- `checkStore()`: the read-only walk of every Work record and Artifact (`system doctor --store`).
- `profileProblem()`: why the profile cannot start this Host (rows to move, ADR-0018).

`runDoctor` and `formatReport` build the report over a `DoctorHost` seam, so
[tests](tests) need no host.
