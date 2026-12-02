# Quota readers, one per vendor

Each module reads one vendor CLI's quota into the shared `QuotaReport` of [quota.ts](../quota.ts) (which imports none of them); the adapter of the Runtime picks its reader ([adapters/](../adapters/README.md)). None runs a model turn except the Claude Code probe.

- [claude-code.ts](claude-code.ts) — `get_usage` control request over stream-json (`readClaudeQuota`, `quotaFromUsage`), the attempt's `rate_limit_event` (`quotaFromRateLimitEvent`) and the one-word probe (`probeClaudeQuota`).
- [codex.ts](codex.ts) — `codex app-server` `account/rateLimits/read` (`readCodexQuota`, `quotaFromRateLimits`).
- [antigravity.ts](antigravity.ts) — `agy -p /usage` for the Account's one group (`readAntigravityQuota`, `AGY_GROUPS`).

See the [package README](../../README.md#quota).
