---
summary: How to sign a website Account in again on the page, what is checked before a login is stored, and what is kept of it
covers: [packages/ui/src/logins.ts, packages/ui/src/page/script/login.js, packages/ui/src/page/script/press.js]
related: ["[[packages/website/docs/sign-in]]", "[[packages/ui/docs/who-can-reach-it]]"]
---
# Store a login

Part of [ui](../README.md). It needs the setting `logins`, or `--logins` by hand, and is for the Accounts of `muse-website`, `chatgpt-website` and `gemini-website` that the settings of the Host home list.

1. Open the Account. On a computer, press "Paste a new login" beside its row of Home first. For an Account that works, unfold "Sign in again".
2. [Copy the login](../../website/docs/sign-in.md#copy-a-login), paste it and press Check. Each press empties the field.
3. Read the line under it. "Signed in. The next Work uses it." needs no restart.

## What is taken

- The Cookie header, with or without `Cookie:`.
- A request copied as cURL, of bash or Windows. Nothing of it is run.
- JSON: `{"cookies": {"<name>": "<value>"}}`, or the list with `name` and `value` that cookie extensions export.
- The lines of a Netscape cookie file.

A request to another site, or cookies of another site alone, are refused. Of all requests of a page, copied at once as cURL, the first to the site that has cookies counts. A bare header does not say its site. The page takes 256 KiB.

## What is checked

The website is asked with the pasted login, from [where the turns of the Account run](../../website/docs/other-machine.md). One check runs at a time, for at most a minute. Nothing is stored when:

- the website refuses the login, or does not answer;
- it could not be asked: `muse-cli`, the machine or the settings of the Account do not work;
- ChatGPT or Gemini gives no email, or not the `email` that the settings declare for the Account;
- it is the login of another Account of the row. That one is known by its declared `email`, else by asking with its stored login, for Muse also by the hash of an earlier check. **An Account of which neither is known, and whose stored login gets no answer, cannot be compared.** Two Accounts with one `cookiesRef` are not compared;
- `.credentials.yaml` was changed by somebody else during the check. Press Check again.

Muse tells no email. When a login is of another person than the one stored here before, it is stored and the page says so.

For ChatGPT the login must come from the browser whose User-Agent the Account has as `userAgent`, which the page does not change.

## What is kept

- **The login**, under the `cookiesRef` of the Account in `.credentials.yaml`. The other entries and comments stay, and the file is replaced in one step, mode 0600.
- **`ui/logins.json`**, without a secret: for each Account when its login was stored, for Muse 8 digits of a hash of the person, and until when the Host rested the Account then.

During a check of Muse the login is also in a [private home](../../website/docs/muse.md#the-private-home), which goes with the check. One that a killed page left goes when the page starts again.

## Until the Host has used it

The Host calls an Account signed out until an Attempt succeeds. After a login was stored the page says "New sign-in saved at …" instead, and asks again once the Host refuses the new login too. It sees that by the new rest of the Account, so it reads the Host every five minutes meanwhile. What it cannot see:

- a refusal whose rest began and ended while the page did not run: the next one shows;
- a second block, where the Host already held the Account as blocked when the login was stored: neither has an end. `system worker list` shows the state.
