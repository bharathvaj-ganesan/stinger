# Working on Stinger

A full-stack framework in [Blood](https://blood-lang.org), pinned to Blood 0.0.29. Blood is new: do not guess syntax. Read
`blood guide`, `blood show --docs NAME` and `blood map --sig 'pkg.*'`.

## Layout

| Path | What |
| --- | --- |
| `packages/http` | `stinger.http`: access rules, errors, the request stack, the server |
| `packages/db` | `stinger.db`: migrations, their risk, the `db` commands, test databases |
| `packages/page` | `stinger.page`: pages, typed calls, assets, and `app.js`, which runs a page |
| `packages/ui` | `stinger.ui`: components, `stinger.css`, and `ui.js` with the keys they need. Read its `README.md` before drawing a page |
| `packages/auth` | `stinger.auth`: accounts, passwords, sessions, setup, and their pages |
| `packages/start` | `stinger.start`: joins all packages into one app. The order of everything around an app is in its `serve.blood` |
| `packages/jobs`, `kv`, `limits`, `health`, `log`, `files`, `mcp`, `passkeys`, `admin`, `peer` | Features, each with a README or notes in its files. `start` joins them |
| `packages/ai`, `report` | Features that an app adds by itself |
| `cli` | `stinger.cli`: the `stinger` command |
| `examples/todos` | The example app. `stinger new` copies its `app` and `server` into a project, so keep it exemplary |
| `examples/gallery` | Every component in every state, on one page |
| `templates` | Other files of a new project. `common` is for all, `sqlite` and `postgres` replace files of the example. `dot-x` becomes `.x` and `{{name}}` the project's name |
| `scripts` | `gate.sh` checks a change, and runs the others |

## Commands

```sh
blood check && blood lint                 # both must be clean
blood test --skip-tag postgres
blood test                                # also needs PostgreSQL, see below
scripts/smoke.sh sqlite                   # makes a project and uses it over HTTP. PORT=... when 18080 is taken
BROWSER=1 SHOTS=/tmp/shots scripts/smoke.sh sqlite         # also in headless Chrome, which needs Node 22
scripts/gallery.sh                        # shows every component at http://127.0.0.1:8090. CHECK=1 tries them in Chrome
DATABASE_URL=postgres://... scripts/smoke.sh postgres      # needs an empty database
blood build stinger.cli.main -o bin/stinger
```

`scripts/gate.sh` runs them for what you changed. There is no GitHub Actions:

1. After every step, `scripts/gate.sh quick`. Once before a push to main, `scripts/gate.sh`.
2. `git config core.hooksPath .githooks`, once in each clone, so that no push goes around it. Never use `--no-verify`.
3. `scripts/gate.sh linux` after a change to files, processes, sockets, signals or timing: Linux shows bugs that macOS hides.

The PostgreSQL tests use `STINGER_TEST_DATABASE_URL`, by default this disposable server:

```sh
docker run -d --rm --name stinger-test-pg -e POSTGRES_PASSWORD=stinger -p 127.0.0.1:55433:5432 postgres:16
```

## Rules

- No Node, no npm, no code from Moskito. Build on Blood's packages before writing something new.
- Reach the clock, network, files, database and randomness only through services (`needs`), so that tests can
  provide their own. Only `main` and tests provide host layers.
- Features are services with layers. Callback types cannot carry `needs`.
- A service that an app implements with a database must not be `shareable`: `sql.Db` is not, and Blood refuses the layer.
- Every behavior of the database is tested on SQLite and on PostgreSQL. Tag the latter `@tag("postgres")`.
- Migration risk is an allow list. When in doubt a statement is `Unknown`.
- In a package manifest keep `test_caps: ...` on one line and `test_deps: [` ... `]` on lines of their own: `stinger new`
  removes them from the vendored copy.
- After changing a manifest, run `blood pkg lock`.
- Conventional Commits.

- `app` of a project has no database driver and no native code, because it is also compiled to WebAssembly. Those belong to
  `server`.
- SQL of a released `schema_N()` never changes. Add `schema_N+1()`.
- Node is only for `scripts/*.mjs`, which test in Chrome.
- Colors, radii and type sizes come from the tokens in `packages/ui/stinger.css`.
- A new or changed component is also in `examples/gallery`, and `scripts/gallery.mjs` uses it with the keyboard.
- What `ui.js` writes into a page is gone after the next drawing. Keep state in the browser's own places (an open popover,
  the focus), or write it again in `sync`.

## Traps

- The closure given to `cmds.call` runs at once with a placeholder. It may only put the reply into a message.
- A struct derives `stinger.http.Input` for limits. `Field` and `Input.Limits` must name the same things.

- A group of layers, `pub layer G = { A, B }`, mixes up the order of two that wrap the same service. Never put both into one.
- `provide { TestDb(...) }` and `sql.tx_write` in the same function do not compile. Call a function with `needs { sql.Db }`.
- `[a, b]` is an array. Write `let xs: Vec<T> = [a, b]` to push to it or to pass it as a `Vec`.
- An `impl` of someone else's trait for someone else's type is refused, which is why `stinger.http.db` converts `sql.Error`.
- `html"""..."""` leaves out any markup put into `<select>`. Use `html.build`, as `stinger.ui.select` does.
- `html.decode_entities` adds 30 KB to a page's WebAssembly.
- `blood test` prints an error as `sql.Error (tag N)`. N differs between programs.
