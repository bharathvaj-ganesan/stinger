# Security

**Stinger is pre-alpha, and so is Blood. Do not keep real people's data in it yet.**

## Not audited

Nobody outside the project has reviewed any of this:

- Stinger itself.
- Blood's HTTP server, its cryptography and its TLS. Passwords are hashed by AWS-LC, a widely used library, but the code that calls it is new.
- With PostgreSQL, the encrypted connection to the database is made by Blood's own TLS. Keep the database on the same machine or a private network.

There are no releases, so there are no security updates to subscribe to. Watch the repository.

## What is protected

| Against | How |
| --- | --- |
| Forgetting to protect an address | The server does not start while an operation lacks an access rule |
| Stolen database | Passwords are Argon2id hashes. Of sessions, API keys and tokens there is only a hash |
| Guessing passwords | Attempts get slower for each address and each account. Unknown emails and wrong passwords look the same |
| Somebody else claiming a new server | The first account needs a code that only the server's output has |
| Other sites acting for a signed-in person | Changes with a cookie must come from the app's own pages. Cookies are `HttpOnly`, `SameSite=Lax`, and need HTTPS |
| Scripts in text that people type | `html"…"` escapes every value, and pages only run scripts of the app itself |
| SQL in text that people type | `sql"…"` sends values apart from the SQL |
| Uploaded pages and scripts | They are sent as something to save, never to run |
| Secrets in the log | Known kinds are replaced. Causes of errors stay in the log and never reach a client |
| Losing data by a migration | Destructive and unknown SQL needs approval of the exact plan |

## What is up to you

- **Whose data it is.** Access rules say who may call, not whose rows come back. Limit every query, and test it with two people.
- **The state of a page** goes to the browser. Keep secrets out of it.
- **HTTPS**, through a proxy. See [Deploying](deploying.md).
- **Who is a super admin**, and who can read `.env` and the server's disk.
- **Settings and the input of jobs** can be read by every super admin. Put no secrets there.
- Rate limits are for each server, in memory. Against a real flood you need something in front.

## Reporting a problem

Do not put the details into a public issue. Open one that only asks for a private way to send them.
