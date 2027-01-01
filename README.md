# Stinger

[![Written in Blood](https://awesome-blood.com/badges/written-in-blood.svg)](https://awesome-blood.com/)

Stinger is a full-stack framework for building apps in [Blood](https://blood-lang.org/). Everything is Blood: the server, the
tools and the pages. There is no Node or npm in the framework or in the apps it makes.

> [!WARNING]
> **Pre-alpha. Not for production.** Everything will change. Blood itself is pre-alpha, and its cryptography and TLS are
> unaudited. The server speaks plain HTTP: run it behind a proxy that terminates TLS.

**In a new project you get** a typed JSON API, pages written in Blood, sign-in with a first-run setup, sessions that people can end,
reviewed migrations on SQLite or PostgreSQL, a server that reloads while you work, and a release that is one program. These are
connected too:

| Package | What |
| --- | --- |
| `jobs` | Background jobs and schedules, kept in the app's database |
| `ui`, `shell`, `settings` | Components, and the frame around an app's pages: sidebar, command menu, settings of an account |
| `files`, `files_page` | File uploads and downloads, kept on disk, and a page to browse them |
| `passkeys` | Signing in with passkeys |
| `mcp` | An MCP server with OAuth and API keys, for AI agents |
| `admin`, `admin_pages` | An internal area at `/admin` for super admins: jobs, errors, logs, settings of the app |
| `kv`, `limits`, `health`, `log`, `peer` | A key-value store and settings, rate limits, health checks, log redaction, client addresses |

`stinger.start` joins them, and [its README](packages/start/README.md) lists the addresses and the settings.

**To add yourself:** `ai`, calls to AI models, and `report`, exports to monitoring.

**Not here yet:** generators.

## Try it

You need [Blood 0.0.29](https://blood-lang.org), on Linux x64 or macOS arm64, and an LLVM that can make WebAssembly:
`brew install llvm lld` or `sudo apt install clang lld`.

CI tests Linux x64. macOS arm64 is supported too, and tested by hand on a developer's Mac.

```sh
git clone https://github.com/bharathvaj-ganesan/stinger && cd stinger
blood build stinger.cli.main -o bin/stinger
export PATH="$PWD/bin:$PATH"

cd .. && stinger new shop && cd shop     # or: stinger new shop --db postgres
stinger dev
```

The server prints an address like `http://localhost:8080/setup?code=…`. Open it, make the first account and add a todo.
Save a file, and the browser follows. For a server, `stinger build` makes one program, `bin/server`, that needs no other file.

## A route

A service lists the operations. `@derive(http.Api)` makes the routes, and each operation says who may call it. A layer does
the work.

```blood
@derive(http.Api, stinger.http.Declared, stinger.page.Calls)
service Todos {
    @http.post(path: "/", status: 201) @stinger.http.session
    @http.body(input)
    fn create(input: Todo.Input) -> Todo fails { http.Answered }
    …
}

/// The API refuses what breaks these limits, and the form on the page shows them.
@derive(std.Json, stinger.http.Input)
struct Todo.Input { @stinger.http.Input(required: true, max: 200) title: str, done: bool = false }
```

## A page

A page is a state, the messages that change it and a function that draws it. The server draws the first state, so the page is
complete HTML before any script runs. The browser runs the same Blood as WebAssembly from there, and changes only what
differs in the DOM.

```blood
@derive(std.Json)
enum TodosPage.Msg { Draft { text: str }, Add, Added { reply: stinger.page.Reply<Todo> } }

const TODOS: Todos.Calls = Todos.Calls { base: "/api/todos" }

fn TodosPage.on(mut s: TodosPage, move msg: TodosPage.Msg, mut cmds: stinger.page.Commands<TodosPage.Msg>) {
    match move msg {
        .Draft { text } => s.draft = text,
        .Add => cmds.call(TODOS.create(Todo.Input { title: s.draft.clone() }), { move reply => TodosPage.Msg.Added { reply } }),
        .Added { reply } => match reply.result() {
            .Ok(todo) => s.todos.insert(0, todo) ?? (),
            .Err(problem) => s.problem = problem.detail,
        },
    }
}
```

`TODOS.create` has the parameters and the answer of the operation above. If the service changes, a page that does not fit it
does not compile. The closure may only put the reply into a message.

- **Files.** `app.js` (written by hand, 10 kB), `app.css` and `app.wasm`, all compressed and cached by the hash of their
  content. The example downloads about 105 kB once.
- **Policy.** Scripts and styles only run from the app itself, and nothing inline does.
- **State is public.** All of it is sent to the browser, so keep secrets out of it. A `std.Redacted` field arrives as
  `<REDACTED>`.
- **Without scripts** people can set up, sign in and read. Changes need scripts.

## `stinger.auth`

- The first account needs a one-time code that the server prints, so a stranger cannot claim a new deployment.
- Passwords are Argon2id hashes, made by AWS-LC. Two are made at a time. Unknown emails and wrong passwords get the same
  answer after the same work.
- A session is a random token. The database has only its SHA-256. Browsers keep it in an `HttpOnly`, `SameSite=Lax` cookie
  that needs HTTPS everywhere but on `localhost`. Programs send it as `Authorization: Bearer`.
- Requests that change something and carry the cookie must come from a page of the app.
- Behind a proxy, pass the `Host` header on, or send `X-Forwarded-Proto: https`.

## `stinger.http`

`Stack` wraps the app and `serve` runs it on Blood's own HTTP server.

- **Access.** Every operation is `public`, `session` or `admin`. A server with a route that has no rule does not start, and
  `serve` only accepts an app that went through `Stack`. Who is calling comes from the `Auth` service:
  `stinger.auth.Sessions`, or `Auth.Tokens` with fixed bearer tokens for a service without accounts.
- **Errors** are `application/problem+json` with a stable `code`, the request ID and, for bad input, one entry per field.
  Somebody who opens an address in a browser gets a page instead, or the sign-in.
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

The colors, sizes and design rules in `packages/ui/stinger.css` are adapted from Groot, see [NOTICE](NOTICE). The rest is
Stinger's own code. Its ideas come from [Groot](https://github.com/AshikNesin/groot), for what an app should start
with and how it looks, and [Moskito](https://github.com/DarthBenro008/moskito), for how a Blood backend can work. Thank you to both.

[MIT](LICENSE)
