---
summary: How to sign a website Account in again on the page
covers: [packages/ui/src/logins.ts, packages/ui/src/page/script/login.js]
---
# Store a login

It needs the setting `logins`, or `--logins` by hand, and is for the Accounts of `muse-website`, `chatgpt-website` and `gemini-website` that the settings of the Host home list.

1. Open the Account on Home. Where it opens beside the list, press "Paste a new login". For an Account that works, unfold "Sign in again".
2. [Copy the login](../../../docs/operations/add-an-account.md#copy-a-website-login), paste it and press Check: the page takes a request of 256 KiB, with what it adds to the login. Each press empties the field. For ChatGPT it must come from the browser whose User-Agent the Account has as `userAgent`. One check runs at a time, for at most a minute. The questions to the other Accounts end 6 seconds before that, or at half of what the pasted login's own check left where that is under 12 seconds.
3. Read the line under it. "Signed in. The next Work uses it." needs no restart. A refusal says why, and stores nothing. When somebody changed `.credentials.yaml` during the check, press Check again. The file is replaced in one step, at mode 0600.

**An Account whose stored login gets no answer can be compared only by its `email` in the settings (ChatGPT, Gemini) or by an earlier check (Muse)**. Without that, and for Accounts that share a `cookiesRef`, which are not compared, see for yourself whose login it is.
