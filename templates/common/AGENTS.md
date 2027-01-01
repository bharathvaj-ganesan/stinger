# Working on {{name}}

A Stinger app in [Blood](https://blood-lang.org) 0.0.29. Blood is new: do not guess syntax. Read `blood guide`, and
`blood show --docs NAME` for anything in Blood or `stinger.*`.

| Path | What |
| --- | --- |
| `app/todos.blood` | An example resource: routes, rules, limits, queries |
| `app/todos_page.blood` | Its page: state, messages, drawing. `todos_page_tests.blood` tests it without a browser |
| `app/routes.blood` | Every resource and page: where it is mounted, its access rules, the pages that go on in the browser, and the layers of the resources |
| `app/migrations.blood` | The schema, in order |
| `app/todo_jobs.blood`, `app/todo_tools.blood` | A background job, and what AI clients can do |
| `app/name.blood` | The name of the app, as people see it |
| `app/app.css` | Styles of this app, after those in `vendor/stinger/ui/stinger.css` |
| `app/testing.blood` | What the app must do on any database |
| `server/app.blood` | What the app stands on: the framework's layers and settings, features that are off |
| `server/` | The program: opens the database. `database_tests.blood` runs the checks of the app on it |
| `vendor/stinger` | The framework. Do not edit it |

```sh
stinger generate resource project name:text 'due:date?'   # a table, its API, page, tools and tests
stinger dev                  # build, migrate and serve, again after each change
stinger check                # types, ownership and lint. --json for tools
stinger test                 # takes the arguments of `blood test`, such as -k adding
stinger db status            # exits 1 unless every migration is applied
stinger db plan              # pending SQL and its risk
stinger db migrate           # --approve HASH for a destructive or unknown plan
stinger build                # bin/server, one program for a server
```

## Rules

- Every operation has one of `@stinger.http.public`, `@stinger.http.session` and `@stinger.http.admin`. The server does not
  start without it. `stinger.http.Current.caller()` is who is calling.
- Limit every query to what the caller may see, with `stinger.http.caller_id()`.
- Put values into SQL as `$name` inside `sql"..."`, never by building text.
- Wrap queries in `stinger.http.db(try ...)?`. It answers 404, 409 or 503 when it should. For other refusals use
  `stinger.http.problem(status, "stable_code", "For a person.")` and `stinger.http.invalid([...])`.
- Declare the limits of input once, with `@derive(stinger.http.Input)`. Operations call `stinger.http.valid(input)?`, and
  pages use `stinger.page.limits(T.fields().name)`.
- Everything in the state of a page is sent to the browser. Keep secrets out of it.
- `on` does no I/O. It calls the API with `cmds.call(...)`, and the closure only puts the reply into a message.
- No inline scripts or styles: the page policy blocks them.
- `app/` must not depend on a database driver or on native code, because it also runs in the browser.
- Never edit a migration that was applied anywhere. Add one with the next free version, one more than the
  highest in `app/migrations.blood`. Show a person the plan of a destructive one
  before you approve it.
- Start a new resource with `stinger generate resource NAME field:type ...`. The types are `text`, `longtext`, `int`, `number`,
  `bool`, `date`, `choice(a,b)` and `ref(resource)`, then `?` if it may stay empty, then `:unique`, `:min=N` or `:max=N`. `--dry-run`
  only lists the files. By hand it needs its file, its migration, its tests in `checks` of `app/testing.blood`, and an entry in each
  list of `app/routes.blood`. Jobs and AI tools need two layers in
  `Resources`: their own and the derived one.
- The framework has routes of its own, such as `/api/me`, `/api/files` and `/admin/api`. `vendor/stinger/start/README.md` lists them.
- Nothing in the app needs Node or npm.
