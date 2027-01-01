# Testing

```sh
stinger test                 # everything in the app
stinger test -k todos        # tests whose name has "todos"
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

Write one function for each resource and call it in `checks`. Always test that one person cannot read or change what belongs to another.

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
