# @system/bootstrap

`system bootstrap check|plan` (commands in the [cli README](../cli/README.md#commands)): whether a
repository is ready for System, read from git alone. A library with no Cordis entry:
`@system/cli`'s thin client calls `bootstrapMain`. It translates workflows with its own `draft-checks.ts` and reads the checks schema through
`@system/work/contract`, never a relative path.
Tests: [tests](tests); the commands through a real Host are in the app's smoke tests.
