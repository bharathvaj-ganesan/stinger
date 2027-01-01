# Testing

```sh
stinger test                 # everything in the app
stinger test -k adding       # tests whose name has "adding"
```

A test is a block in a file whose name ends in `_tests.blood`. Inside, `?` may be used freely, and `assert` shows both sides when it fails.

## The whole app, without a server

`app/testing.blood` sends requests to the app and looks at the answers. No port is opened, and two people, `ada` and `bob`, are
known by fixed tokens:

```blood
let made = send(.Post, "/api/todos", "ada", "{\"title\": \" Milk \"}")
assert made.status == 201
// Nobody sees what belongs to somebody else.
assert text_of(send(.Get, "/api/todos", "bob")) == "[]"
```

`server/database_tests.blood` runs these checks on the database you chose. Each test gets the migrated tables, and everything it wrote
is undone at the end.

Write one function for each resource and call it in `checks`. Always test that one person cannot read or change what belongs to another. Everything
in `checks` works on the same database, one after the other, so call yours after those that are there.

## A tool of an AI client

Tools ask who is calling, like the API. `stinger.http.as_caller` answers for them:

```blood
fn tools_work() needs { TodoTools, stinger.http.Current } fails { http.Answered } {
    let made = stinger.http.as_caller(.{ id: "ada" }) { TodoTools.create_todo("Eggs")? }
    assert made.title == "Eggs"
    let seen = stinger.http.as_caller(.{ id: "ada" }) { TodoTools.list_todos()? }
    assert seen.contains(made)
    // Somebody else's client sees nothing of it.
    assert stinger.http.as_caller(.{ id: "bob" }) { TodoTools.list_todos()? }.is_empty()
}
```

Call it in `checks` as `tools_work() catch { http.Answered { .. } => { assert false } }`. Use `.{ id: "ada", admin: true }` for a super admin.

## A job and its log

Put the job into the queue, and run it as the worker would:

```blood
fn old_todos_go() needs { stinger.jobs.Handlers, stinger.jobs.Wake, sql.Db, std.sys.Clock, std.sys.Random } fails { sql.Error, std.json.Bad } {
    let _ = sql"INSERT INTO todos (id, account_id, title, done, created_at) VALUES (${"old"}, ${"ada"}, ${"Milk"}, ${true}, ${"2020-01-01T00:00:00Z"})".exec()?

    let id = TodoJobs.Jobs.cleanup(OldTodos { days_to_keep: 30 }, .{})?
    let run = stinger.jobs.Run { job_id: id.clone(), name: "todo_cleanup", attempt: 1 }
    let .Done { output } = stinger.jobs.Handlers.run(run, "{\"days_to_keep\":30}") else { assert false; return }
    assert std.json.decode<DeletedTodos>(output)? == DeletedTodos { deleted: 1 }

    assert sql"SELECT message FROM jobs_logs WHERE job_id = $id".scalar<str>()? == "Deleted old todos"
}
```

What `run` gives back is `.Done`, `.Failed { error }`, or `.Invalid { error }` for an input that does not fit. What your code wrote with `run.log` is in the
table `jobs_logs`.

## A page, without a browser

Give the page a message, and look at its state, its HTML and the requests it wants to send:

```blood
let s = opened()
let cmds = stinger.page.Commands.none<TodosPage.Msg>()
TodosPage.on(mut s, .Draft { text: "Eggs" }, mut cmds)
TodosPage.on(mut s, .Add, mut cmds)
assert cmds.sent() == ["POST /api/todos {\"title\":\"Eggs\",\"done\":false}"]
TodosPage.on(mut s, .Added { reply: stinger.page.Reply.ok(todo("3", "Eggs")) }, mut cmds)
assert s.todos[0].title == "Eggs"
```

`stinger.page.Reply.failed(problem)` plays a failure. See `app/todos_page_tests.blood`.

## PostgreSQL

In a project made with `--db postgres`, the tests use the database in `DATABASE_URL`. They work in a schema of their own and undo everything,
so your data stays as it is. To keep them apart all the same, start a server that is thrown away when it stops:

```sh
docker run -d --rm --name shop-test -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:16
DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/postgres stinger test
docker stop shop-test
```
