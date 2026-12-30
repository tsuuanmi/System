---
summary: Copy a website login for the Host, and see which email it belongs to
covers: [packages/website/src/secrets.ts, packages/website/src/login.ts]
<<<<<<< HEAD
related: ["[[docs/operations/add-an-account]]", "[[packages/website/docs/settings]]"]
---
# Sign in

Part of [website](../README.md). The whole order of work: [Add an Account](../../../docs/operations/add-an-account.md#steps). System never signs in, and changes no stored login by itself.
=======
---
# Sign in

The whole order of work: [Sign in an Account](../../../docs/operations/sign-in-an-account.md). System never signs in, and changes no stored login by itself.
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc

## Copy a login

1. Close every private window: open ones share a session, which can give the login of another Account. Open one and sign in there with one account only.
2. Copy the value. A Cookie header is copied complete, without the prefix `Cookie:`.

   | Website | What to copy |
   | --- | --- |
   | Gemini | The Cookie header of a request to `gemini.google.com` |
   | ChatGPT | The Cookie header, and the User-Agent of the same browser for `userAgent` |
   | Muse | The Cookie header of a request to `muse.ai` ([setup](../../../docs/operations/add-an-account.md#a-muse-account)) |

3. Close the window at once, **without signing out**: signing out ends the session that the Host was given. Only then go on to the next Account.
4. Paste it [on the dashboard](../../ui/docs/store-a-login.md), which checks and stores it, where the setting `logins` is on and the Account is listed. Else [send it to the Host's machine](../../../docs/operations/add-an-account.md#steps) and store it under the name in `cookiesRef`, keeping the others. It is kept in `.credentials.yaml` in the Host home, a secret that only its owner may read (`chmod 600`).
5. Run `system account list`.

Nothing renews a session; one can end within hours. When an Attempt is `signed-out`, sign in with the email that `account list` names, and replace the value: on the dashboard, or under the same name. Keep the `ref`. No restart is needed.

## See whose login it is

`system account list` (MCP: `account_list`) asks each website anew, without a turn, and shows the declared email and the one the website says. It warns of two Accounts with one login, which adds no quota, of an email other than the declared one, and of an Account that is signed out.

- Muse is not asked here: the state is `unknown`, and only a declared `email` is compared.
- No answer within 20 seconds, or a [machine](other-machine.md) that is away, gives `unknown`.

An email is a personal detail: it is only in the settings and in this answer, never in the reason or log of an Attempt, which can be published.

## What is redacted

From the prompt and every recorded string:

- the whole credential, and each cookie value of 20 characters or more. **A shorter one is not redacted**: it is taken for a setting;
- what the turn learned, such as an access token;
- the value, of 20 characters or more, of a JSON field named `token`, `…_token` or `…Token`.

The Host withholds the credential and the same cookie values from what it publishes.
