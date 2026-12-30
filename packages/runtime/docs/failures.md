---
summary: What to do when a CLI changes its wording, and how to sign in again
covers: [packages/runtime/src/vendor-text.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/run-an-attempt]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Failures

Part of [runtime](../README.md). Code: `src/vendor-text.ts`, the one place where a CLI's own wording is read.

**A wording that `src/vendor-text.ts` does not know can end the Work**: add it there when a CLI changes its messages.

## Sign in again

The reason names the act and never a value. For an Account, do [what the first sign-in asks](accounts-and-quota.md#sign-in) again. Else:

| Login | Do |
| --- | --- |
| A Claude Code login file on macOS | Run `CLAUDE_CONFIG_DIR=<configDir> claude auth login` over SSH |
| The operator's own Claude Code login | Run `claude` and log in. It gets no step until [its rest ends](../../work/docs/routing.md) or the Host restarts. On macOS with the sandbox on, list an Account instead |
| Antigravity | Run `agy login --no-browser` |
