# stinger.passkeys

Signing in with Face ID, Touch ID, Windows Hello or a security key, through WebAuthn Level 3. The behavior follows
the passkeys of [Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, which is MIT licensed.

| File | What |
| --- | --- |
| `ceremony.blood` | The checks of both ceremonies. No clock, network or database, only `crypto.Crypto` |
| `authenticator.blood`, `key.blood` | Authenticator data, attestation objects, COSE keys, signatures |
| `sign_in.blood` | The ceremonies over HTTP, their challenges, and the `SignIn` seam |
| `passkeys.blood` | The list of a person's own passkeys: show, rename, delete |
| `browser.blood` | The script for pages |
| `schema.blood`, `relying_party.blood` | Tables and settings |

## Use it

1. Put `stinger.passkeys.schema_1()` in a migration of the app.
2. Provide `stinger.passkeys.SignIn`. `start` gets the account id of someone who proved to have its passkey, and
   answers with the session cookie, or `None` to refuse. A login needs no cookie, so `start` is the place to refuse a
   request that another site made the browser send.
3. Mount `Passkeys` and `Ceremonies`, and give the stack their rules:

   ```blood
   @http.mount(path: "/passkeys")
   fn passkeys(mut r: http.At<stinger.passkeys.Passkeys.Http.Routes>) -> http.Response
   @http.mount(path: "/passkeys/ceremony")
   fn ceremonies(mut r: http.At<stinger.passkeys.Ceremonies.Http.Routes>) -> http.Response
   ```

4. Provide the layers. The native crypto belongs in `deps` of the app, with `allow_ffi: true`:

   ```blood
   let site = stinger.passkeys.RelyingParty.new("My app", "https://app.example")?
   provide { crypto.awslc.Sys, crypto.awslc.Live, stinger.passkeys.Ceremonies.Sql(site), stinger.passkeys.Passkeys.Sql } { ... }
   ```

   The origin is what the address bar shows. Passkeys belong to its host, or to a parent domain given as the third
   argument, and stop working when that changes. `site.security_keys = true` also lets people register hardware keys.
5. Limit how often a client may call the two login operations. Each `login/begin` stores a row for five minutes.
6. Call `stinger.passkeys.remove_account(id)` where the app deletes an account.

## Pages

A page needs the script and some attributes. It runs under `script-src 'self'; connect-src 'self'`, and nothing is inline.

```html
<script type="module" src="${stinger.passkeys.script_url("/api/passkeys/ceremony")}"></script>

<input name="email" autocomplete="username webauthn">
<button type="button" data-passkey="sign-in" data-next="/">Sign in with a passkey</button>
<p data-passkey-message role="alert"></p>

<form data-passkey="register"><input name="name" maxlength="100"><button>Add a passkey</button></form>
```

- A field with `autocomplete="username webauthn"` offers passkeys as soon as the page is open.
- When it worked, the browser goes to `data-next`, or loads the page again without one. Errors in words go into every
  `[data-passkey-message]`.
- Before that, the document gets a `passkey` event whose `detail` has `action`, `state` (`done` or `failed`), and
  `answer` or `message` and `code`. `preventDefault()` keeps the page as it is.
- `<html>` gets `data-no-passkeys` where the browser has none, for styles to hide the buttons.
- A script can import `register(name)`, `signIn()`, `autofill()`, `abort()`, `supported()` and `autofillSupported()`.

## HTTP

Below the mounts of step 3. Errors are `application/problem+json`.

| | | |
| --- | --- | --- |
| `GET /passkeys` | session | The caller's passkeys |
| `PATCH /passkeys/{id}` | session | `{ name }`, 1 to 100 characters |
| `DELETE /passkeys/{id}` | session | 409 `last_passkey` for the only one |
| `POST /passkeys/ceremony/register/begin` | session | Options for `navigator.credentials.create` |
| `POST /passkeys/ceremony/register/finish` | session | `{ response, name? }`, answers 201 and the passkey |
| `POST /passkeys/ceremony/login/begin` | public | Options for `navigator.credentials.get`, the same for everyone |
| `POST /passkeys/ceremony/login/finish` | public | The browser's response, answers what `SignIn.start` does |
| `GET /passkeys/ceremony/script.js` | public | The script |

A refused ceremony is `passkey_refused`, 400 for a registration and 401 for a login, and never says why. The reason is
the `cause` on the request's log line, such as `passkey refused: Fault.WrongOrigin` when the settings do not match the
address. An old or used challenge is 400 `challenge_expired`.

## Differences from Groot

- User verification is `required` in the options too. Groot asks for `preferred` and then refuses answers without it.
- The passkey must be discoverable (`residentKey: required`), since signing in has no other way to find it.
- Every account has one user handle, a hash of its id, and a login has to return it.
- An account has at most 100 passkeys.
- Attestation other than none, or the new key's own signature, is refused. Browsers send nothing else when asked for none.
- Two deletions at once leave one passkey on PostgreSQL too.

## Tests

```sh
blood test packages/passkeys --skip-tag postgres
blood test packages/passkeys            # needs PostgreSQL, see AGENTS.md
```

`vectors_tests.blood` has the test vectors of the standard. `browser_tests.blood` runs the script in headless Chrome
with the virtual authenticator, and is skipped without Chrome. `CHROME` names another one.
