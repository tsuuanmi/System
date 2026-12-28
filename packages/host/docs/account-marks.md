---
summary: How long the Host believes that an Account is signed out, paused, resting or out of quota, and how to clear it
related: ["[[packages/work/README]]", "[[packages/host/docs/settings]]"]
---
# Marks of an Account

Part of [host](../README.md). The Host keeps what it [learned of an Account](../../work/docs/accounts.md#how-long-an-account-rests) as a mark. The first step routed to the Account after the mark has ended tries it again.

| Mark | Why | Believed until |
| --- | --- | --- |
| `signed-out` | Its login was refused | Its login changes, or its [rest](../../work/docs/accounts.md#how-long-an-account-rests) ends if that is sooner |
| `paused` | The provider blocked another Account | [The pause ends](../../work/docs/accounts.md#when-a-provider-blocks-an-account), also over a restart |
| `resting` | An overloaded answer | Its rest ends, also over a restart |
| `over` | Out of quota | 30 minutes, or its window resets or its rest ends if that is sooner |
| `over`, of a website or of Claude Code on your own login, which cannot say their quota | Out of quota | Its window resets, or its rest ends when the service gave no reset |

Meanwhile a step goes to another capable Account, or waits while one is busy or [back within the hour](../../work/docs/routing.md#wait-for-an-account). With none left the step fails, and with it the Work, unless a pool can go on without it.

## Clear a mark

- **A login renewed under the same credential name** ends `signed-out` at the next step routed, without an edit or a restart.
- **Claude Code on your own login** is the exception: the Host does not read that login. The mark ends with its rest or at a restart.
- **Sooner**: remove the Account from its row and save. When `system worker list` no longer names it, add it back and save. An edit of another Account keeps the marks.
- **Never do that with the only Account of `claude-code`**: while the row lists none, its steps run on [your own login](../../runtime/docs/settings.md). Restart the Host there.
- **A restart** clears `signed-out` and `over`, and keeps `paused` and `resting`.
