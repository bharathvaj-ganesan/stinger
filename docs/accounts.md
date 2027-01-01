# Accounts, access rules and passkeys

## Who may do what

Every operation of every service carries one of these. The server does not start while one is missing:

| | |
| --- | --- |
| `@stinger.http.public` | Everyone |
| `@stinger.http.session` | Everyone who is signed in |
| `@stinger.http.admin` | Super admins, who run the app |

These say who may *call* an operation. Whose data it returns is up to your queries: limit each to
`stinger.http.Current.caller()`. `stinger.http.caller_id()` is the ID of the account. There are no other roles yet. Add a column or a table of your own for
them, and check it in your operations.

## Accounts

- The first account is made at `/setup` with a code that the server prints. After that, the page is closed for good.
- People sign in at `/login` and stay signed in for 30 days in that browser. Programs may send the same token as `Authorization: Bearer`.
- There is no page to sign up, and no password reset by email, because Stinger sends no email yet.

Further accounts are made by a program of yours. Set `ADMIN_AUTH_KEY` to at least 32 random characters:

```sh
curl -X POST https://app.example.com/api/users -H "X-Admin-Auth-Key: $ADMIN_AUTH_KEY" \
  -H 'Content-Type: application/json' -d '{"email":"grace@example.com","password":"a long first password"}'
```

The key opens only `/api/users`, which also lists and deletes accounts. Without the variable those routes do not exist.

What people can do with their own account. All but the last is also in Settings › Account:

| | |
| --- | --- |
| `GET /api/me` | Who am I |
| `GET /api/me/sessions`, `DELETE /api/me/sessions/{id}` | See where they are signed in, and end one |
| `DELETE /api/me/sessions` | Sign out everywhere |
| `PUT /api/me/password` | Change the password, which ends all other sessions |
| `POST /api/me/delete` | Delete the account and everything that belongs to it. There is no page for it yet |

Pages can call them as `stinger.auth.Me.Calls { base: "/api/me" }`.

## Super admins

```sh
stinger admin list
stinger admin add grace@example.com
stinger admin remove grace@example.com
```

On a server it is `bin/server admin …`. The last super admin cannot be removed.

## Passkeys

Somebody who is signed in can add a passkey in Settings › Security, and then sign in with a fingerprint or a face instead of the password.

Passkeys belong to the address of the app. Set `ORIGIN` on a server before anybody adds one. When the address changes, the old ones stop working.

To do without them, set `features: .{ passkeys: false }` in `server/app.blood`, and leave the section out of the settings.

## Guessing passwords

Attempts are slowed down for each address, and for each account. After a few wrong ones the wait grows from seconds to most of an
hour. An account is never locked, so a stranger cannot keep its owner out. For this the server has to know who is asking: see
`TRUSTED_PROXIES` in [Deploying](deploying.md).
