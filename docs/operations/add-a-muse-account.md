---
summary: How to add a muse.ai login whose Worker runs muse-cli
related: ["[[docs/operations/add-an-account]]", "[[docs/operations/send-a-login]]", "[[packages/website/README]]"]
---
# Add a Muse Account

A Muse Account is a muse.ai login. Its Worker runs the [muse-cli](https://github.com/nikships/muse-cli) command (MIT) for each turn. The row `muse-website` has one Worker for each Account it lists, and none without one ([the row](../../packages/website/docs/muse.md)).

**Use an Account with no connected apps.** Muse is a personal agent: it can act on whatever apps the Account has connected (mail, calendars, payments), and a Task's text reaches it.

1. **Install muse-cli** for the user the Host runs as. The installer adds uv, the command (in `~/.local/bin`), an agent skill and Bun for its full-screen app; `MUSE_CLI_NO_LAUNCH=1` keeps it from opening that app. `uv tool install muse-cli` installs the command alone.

   ```sh
   curl -fsSL https://raw.githubusercontent.com/nikships/muse-cli/main/install.sh | MUSE_CLI_NO_LAUNCH=1 bash
   muse-cli --version
   ```

   The command must be a readable Python script, not a shell wrapper or a compiled program: `head -n 1 ~/.local/bin/muse-cli` shows a first line that names a Python interpreter ([which lines are taken, and why](../../packages/website/docs/muse.md#the-text-is-not-on-a-command-line)).

2. **Store the login.** Signed in at https://muse.ai/ in [a private window of its own](../../packages/website/docs/sign-in.md#copy-a-login), copy the `Cookie` header of a request to `muse.ai` from the browser's developer tools (it holds `hatch_sess`). [Send it](send-a-login.md), [see that no other Account holds it](../../packages/website/docs/sign-in.md#two-accounts-with-one-login), and only then store it under a name you choose, such as `MUSE_WEBSITE_COOKIES_1`.

3. **List the Account** in `cordis.patch.yml`. Name the command by its full path: a Host started by systemd may not have `~/.local/bin` on its `PATH`.

   ```yaml
   - id: muse-website
     config:
       accounts:
         - ref: muse-website/1
           cookiesRef: MUSE_WEBSITE_COOKIES_1
           command: /home/<you>/.local/bin/muse-cli
           capabilities: [brainstorm.idea]
   ```

4. **Look** with `system worker list`: [the states](add-an-account.md#look). The Host applies the edit without a restart. When the login ends, [renew it](add-an-account.md#renew-a-login).
