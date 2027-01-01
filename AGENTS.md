# Working on Stinger

A full-stack framework in [Blood](https://blood-lang.org), pinned to Blood 0.0.29. Blood is new: do not guess syntax. Read
`blood guide`, `blood show --docs NAME` and `blood map --sig 'pkg.*'`.

## Layout

| Path | What |
| --- | --- |
| `packages/http` | `stinger.http`: access rules, errors, the request stack, the server |
| `packages/db` | `stinger.db`: migrations, their risk, the `db` commands, test databases |
| `cli` | `stinger.cli`: the `stinger` command |
| `examples/notes` | The example app. `stinger new` copies it to `app/` of a project, so keep it exemplary |
| `templates` | Other files of a new project. `common` is for all, `sqlite` and `postgres` replace files of the example. `dot-x` becomes `.x` and `{{name}}` the project's name |
| `scripts` | What CI runs |

## Commands

```sh
blood check && blood lint                 # both must be clean
blood test --skip-tag postgres
blood test                                # also needs PostgreSQL, see below
scripts/smoke.sh sqlite                   # makes a project and uses it over HTTP
DATABASE_URL=postgres://... scripts/smoke.sh postgres      # needs an empty database
blood build stinger.cli.main -o bin/stinger
```

The PostgreSQL tests use `STINGER_TEST_DATABASE_URL`, by default this disposable server:

```sh
docker run -d --rm --name stinger-test-pg -e POSTGRES_PASSWORD=stinger -p 127.0.0.1:55433:5432 postgres:16
```

## Rules

- No Node, no npm, no code from Moskito. Build on Blood's packages before writing something new.
- Reach the clock, network, files, database and randomness only through services (`needs`), so that another runtime can
  provide them. Only `main` and tests provide host layers.
- Features are services with layers. Callback types cannot carry `needs`.
- A service that an app implements with a database must not be `shareable`: `sql.Db` is not, and Blood refuses the layer.
- Every behavior of the database is tested on SQLite and on PostgreSQL. Tag the latter `@tag("postgres")`.
- Migration risk is an allow list. When in doubt a statement is `Unknown`.
- In a package manifest keep `test_caps: ...` on one line and `test_deps: [` ... `]` on lines of their own: `stinger new`
  removes them from the vendored copy.
- After changing a manifest, run `blood pkg lock`.
- Conventional Commits.

## Traps

- `provide { TestDb(...) }` and `sql.tx_write` in the same function do not compile. Call a function with `needs { sql.Db }`.
- `[a, b]` is an array. Write `let xs: Vec<T> = [a, b]` to push to it or to pass it as a `Vec`.
- An `impl` of someone else's trait for someone else's type is refused, which is why `stinger.http.db` converts `sql.Error`.
- `blood test` prints an error as `sql.Error (tag N)`. N differs between programs.
