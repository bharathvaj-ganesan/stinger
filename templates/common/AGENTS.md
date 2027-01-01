# Working on {{name}}

A Stinger app in [Blood](https://blood-lang.org) 0.0.29. Blood is new: do not guess syntax. Read `blood guide`, and
`blood show --docs NAME` for anything in Blood or `stinger.*`.

| Path | What |
| --- | --- |
| `app/notes.blood` | An example resource: routes, rules, queries. Copy it or delete it |
| `app/notes_tests.blood` | What that resource must do. `app/database_tests.blood` runs it on the database |
| `app/routes.blood` | Where each resource is mounted, and the access rules of all of them |
| `app/migrations.blood` | The schema, in order |
| `app/server.blood` | Settings, and everything around the routes |
| `app/main.blood` | Opens the database and starts the program |
| `vendor/stinger` | The framework. Do not edit it |

```sh
stinger check                # types, ownership and lint. --json for tools
stinger test                 # takes the arguments of `blood test`, such as -k notes
stinger db status            # exits 1 unless every migration is applied
stinger db plan              # pending SQL and its risk
stinger db migrate           # --approve HASH for a destructive or unknown plan
blood run app.main           # http://127.0.0.1:8080
```

## Rules

- Every operation has one of `@stinger.http.public`, `@stinger.http.session` and `@stinger.http.admin`. The server does not
  start without it. `stinger.http.Current.caller()` is who is calling.
- Put values into SQL as `$name` inside `sql"..."`, never by building text.
- Wrap queries in `stinger.http.db(try ...)?`. It answers 404, 409 or 503 when it should. For other refusals use
  `stinger.http.problem(status, "stable_code", "For a person.")` and `stinger.http.invalid([...])`.
- Never edit a migration that was applied anywhere. Add one with the next version. Show a person the plan of a destructive
  one before you approve it.
- A new resource needs four things: its file, its migration, a mount and its rules in `app/routes.blood`, and its layer in
  the `provide` of `serve` and of the tests.
- Test through `http.call`, as `notes_tests.blood` does: that covers the rules and the errors too.
- Nothing in the app needs Node or npm.
