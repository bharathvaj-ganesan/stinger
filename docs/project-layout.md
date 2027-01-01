# How a project is laid out

```
app/                     what your app is
  routes.blood           every page and address, who may use it, the menus and the layers
  migrations.blood       the tables, in order
  todos.blood            an example resource: its API and its queries
  todos_page.blood       its page
  todo_jobs.blood        its background job
  todo_tools.blood       what AI clients can do with it
  browser.blood          the function that the browser calls
  testing.blood          what the app must do on any database
  name.blood, app.css    the name people see, and your styles
server/                  the program around it
  app.blood              which parts are used, and the settings of the framework
  main.blood             opens the database and starts
vendor/stinger/          the framework, as source
.env                     settings of this computer. Not committed
```

Three rules explain most of it:

- **`app/` also runs in the browser.** It is compiled twice, for the server and to WebAssembly. So it must not use a database
  driver or native code. Those belong to `server/`.
- **Everything is listed.** There is no folder that is scanned for routes or jobs. A resource works once it is in the lists of
  `routes.blood`. A mistake is found when you build, or when the server starts.
- **The framework is in your project.** `stinger new` copies it into `vendor/stinger`, so the project builds anywhere. Do not edit it.

## Updating the framework

There are no releases yet. Commit your work first, then get the newest Stinger and make a new project with it, outside of yours:

```sh
cd stinger && git pull && blood build stinger.cli.main -o bin/stinger
mkdir /tmp/newest && cd /tmp/newest && stinger new shop
```

Use the name of your own project in place of `shop`. In your project, take over the framework from there:

```sh
rm -rf vendor/stinger && cp -R /tmp/newest/shop/vendor/stinger vendor/stinger
blood pkg lock && stinger check && stinger test && stinger db plan
```

Compare `app/` and `server/` with the new project for changes that you need to make by hand, such as a new migration. `git diff --no-index /tmp/newest/shop/server server`
shows them.

## Commands

| | |
| --- | --- |
| `stinger dev` | Builds, migrates and serves, again after each change |
| `stinger generate resource` | A table with its API, page and tests: see [The generator](generator.md) |
| `stinger check` | Types, ownership and lint |
| `stinger test` | The tests. Takes the arguments of `blood test`, such as `-k adding` |
| `stinger db status`, `plan`, `migrate` | See [Resources and migrations](resources-and-migrations.md) |
| `stinger admin list`, `add EMAIL`, `remove EMAIL` | Who is a super admin |
| `stinger build` | `bin/server`, one program for a server |

`check`, `build` and the `db` commands take `--json`, which prints one object with `ok`, `code`, `message` and `data`. They exit
with 0 for success, 1 for a problem and 2 for a command that makes no sense.

`AGENTS.md` in the project tells coding agents the same rules.
