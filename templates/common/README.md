# {{name}}

An app made with [Stinger](https://github.com/bharathvaj-ganesan/stinger), which is pre-alpha: do not run it in production.
Blood's cryptography and TLS are unaudited. The server speaks plain HTTP, so put a proxy that terminates TLS in front of it.

```sh
stinger test
stinger db migrate
blood run app.main
```

Settings come from the environment or `.env`, which is not committed:

| Name | |
| --- | --- |
| `DATABASE_URL` | The database. Required |
| `PORT` | 8080 by default |
| `API_TOKEN` | Whoever sends it as `Authorization: Bearer` is an administrator. Without it only public routes answer |

`AGENTS.md` says where things are and how to change them.
