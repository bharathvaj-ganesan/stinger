# Stinger

[![Written in Blood](https://awesome-blood.com/badges/written-in-blood.svg)](https://awesome-blood.com/)

Stinger is a full-stack framework for building apps in [Blood](https://blood-lang.org/). Everything is Blood: the server, the
tools and, later, the pages. There is no Node or npm in the framework or in the apps it makes.

> [!WARNING]
> **Pre-alpha. Not for production.** Everything will change. Blood itself is pre-alpha, and its cryptography and TLS are
> unaudited. The server speaks plain HTTP: run it behind a proxy that terminates TLS.

What exists today is the base: a typed JSON API, migrations, and a command that makes a project. Accounts, pages, jobs,
files, AI, MCP, a UI kit and an admin area come later and are not here yet.

## Try it

You need [Blood 0.0.29](https://blood-lang.org) and Clang, on Linux x64 or macOS arm64.

```sh
git clone https://github.com/bharathvaj-ganesan/stinger && cd stinger
blood build stinger.cli.main -o bin/stinger
export PATH="$PWD/bin:$PATH"

cd .. && stinger new shop && cd shop     # or: stinger new shop --db postgres
stinger test
stinger db migrate
blood run app.main
```

In another terminal, in `shop`:

```console
$ curl -X POST localhost:8080/notes -d '{"title":"Hi"}'
{"status":401,"code":"unauthenticated","title":"Unauthorized","detail":"This needs a signed-in caller.","request_id":"…"}

$ curl -X POST localhost:8080/notes -H "Authorization: Bearer $(sed -n 's/^API_TOKEN=//p' .env)" -d '{"title":"Hi"}'
{"id":"01a2…","title":"Hi","body":"","created_at":"2027-01-01T04:33:30.190766Z"}
```

## A route

A service lists the operations. `@derive(http.Api)` makes the routes and a typed client, and each operation says who may
call it. A layer does the work.

```blood
@derive(http.Api, stinger.http.Declared)
service Notes {
    @http.get(path: "/{id}") @stinger.http.public
    fn get(id: str) -> Note fails { http.Answered }

    @http.delete(path: "/{id}", status: 204) @stinger.http.admin
    fn delete(id: str) fails { http.Answered }
}

layer Notes.Sql: Notes needs { sql.Db, stinger.http.Current } {
    fn get(id: str) -> Note fails { http.Answered } {
        stinger.http.db(try sql"SELECT id, title FROM notes WHERE id = $id".query_one<Note>())?
    }
    …
}
```

## `stinger.http`

`Stack` wraps the app and `serve` runs it on Blood's own HTTP server.

- **Access.** Every operation is `public`, `session` or `admin`. A server with a route that has no rule does not start, and
  `serve` only accepts an app that went through `Stack`. Who is calling comes from the `Auth` service. Until Stinger has
  accounts, its layers are `Auth.Tokens` (fixed bearer tokens) and `Auth.Nobody`.
- **Errors** are `application/problem+json` with a stable `code`, the request ID and, for bad input, one entry per field.
  The cause of a server error goes to the log and never to the client.
- **Each request** gets an ID (or keeps a well-formed `X-Request-Id`), security headers and one JSON log line.
- **CORS** allows only the origins in `Options.cors`: none by default.
- **Bodies** may have 1 MiB. `max_body` on a route changes that for the route. One gap: a chunked body larger than the
  largest limit of any route is refused by Blood's connection code, with a plain-text 413 and no log line.
- **Workers.** One thread does the socket I/O and 16 workers run handlers, so a slow query delays nobody else until all
  workers wait.
- **Shutdown.** SIGINT and SIGTERM let open requests finish for up to 10 seconds. After that their clients are cut off, but
  the program still waits for handlers that are running.

## `stinger.db`

Migrations are SQL in the app's `migrations.blood`, in order. `schema_migrations` records a SHA-256 of each one.

```console
$ stinger db plan
Database: app.db

2 drop_notes
  [destructive] removes what exists
    DROP TABLE notes

Risk: destructive. To apply exactly this plan: db migrate --approve e29a337c…
```

- `db migrate` applies everything pending in one transaction. Processes that start together take turns.
- Risks are `safe`, `caution`, `unknown` and `destructive`. Only statements that are recognised in full are safe or need
  caution. Unknown and destructive ones need the hash of the plan, which covers the database, what is applied and every
  pending statement.
- A migration that was edited after it was applied is refused, and so is a new one below the newest applied.
- The server never changes the schema. It does not start while a migration is pending.
- `TestDb` gives each test the migrated schema and always rolls back, on SQLite and on PostgreSQL.

Not supported yet: a SQLite migration that turns `foreign_keys` off, and PostgreSQL statements that cannot run in a
transaction, such as `CREATE INDEX CONCURRENTLY`.

## How a project gets the framework

Stinger is not published, so `stinger new` copies `packages/` of your checkout into `vendor/stinger/` of the project. The
project then builds anywhere, without this checkout. To update it, replace that folder. Once there are releases, the folder
becomes a dependency on a tag.

## Credits

Stinger's code is its own. Its ideas come from [Groot](https://github.com/AshikNesin/groot), for what an app should start
with, and [Moskito](https://github.com/DarthBenro008/moskito), for how a Blood backend can work. Thank you to both.

[MIT](LICENSE)
