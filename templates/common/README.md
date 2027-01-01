# {{name}}

An app made with [Stinger](https://github.com/bharathvaj-ganesan/stinger), which is pre-alpha: do not run it in production.
Blood's cryptography and TLS are unaudited. The server speaks plain HTTP, so put a proxy that terminates TLS in front of it.

```sh
stinger dev      # http://localhost:8080, rebuilt when a file changes
stinger test
stinger build    # bin/server, one program for a server
```

Settings come from the environment or `.env`, which is not committed:

| Name | |
| --- | --- |
| `DATABASE_URL` | The database. Required |
| `PORT`, `HOST` | 8080 and 127.0.0.1 by default. `HOST=0.0.0.0` accepts other machines |
| `ORIGIN` | The public address, such as `https://app.example.com`. Set it on a server |
| `TRUSTED_PROXIES` | Addresses of proxies, separated by commas, such as `10.0.0.0/8`. Only these may say in `X-Forwarded-For` who a client is, which decides how often it may try to sign in. A proxy on the same machine is trusted by default |
| `ADMIN_AUTH_KEY` | At least 32 characters. Lets programs make accounts at `/api/users` |
| `FILES_DIR` | Where uploaded files go. `files` by default |

The server prints an address with a code while there is no account. Open it to make the first one, which may do everything.
`./server admin add EMAIL` makes another account a super admin.

To deploy, copy `bin/server` and run `./server db migrate`, then `./server`. The proxy must pass the `Host` header on.

`AGENTS.md` says where things are and how to change them.
