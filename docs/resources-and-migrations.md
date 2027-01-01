# Resources and migrations

A *resource* is a table, the rules for it and its JSON API. This page adds one by hand: short notes.
[`stinger generate resource`](generator.md) writes all of it for you, with a page.

## 1. The table

Add a migration to the end of the list in `app/migrations.blood`. The framework's own tables have the versions 1 to 7 and the
example has 8 and 9, so this is 10:

```blood
sql.Migration {
    version: 10,
    name: "notes",
    up: """
        CREATE TABLE notes (
            id TEXT PRIMARY KEY,
            account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
            text TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE INDEX notes_account ON notes (account_id);
        """,
},
```

`ON DELETE CASCADE` deletes somebody's notes together with their account.

## 2. The API

Put this into `app/notes.blood`:

```blood
/// Short notes of one person.
namespace app

@derive(sql.Row, std.Json, Eq, Show)
struct Note { id: str, text: str, created_at: str }

@derive(std.Json, stinger.http.Input)
struct Note.Input { @stinger.http.Input(required: true, max: 500) text: str }

@derive(http.Api, stinger.http.Declared, stinger.page.Calls)
pub service Notes {
    @http.get(path: "/") @stinger.http.session
    fn list() -> Vec<Note> fails { http.Answered }

    @http.post(path: "/", status: 201) @stinger.http.session
    @http.body(input)
    fn add(input: Note.Input) -> Note fails { http.Answered }
}

pub layer Notes.Sql: Notes needs { sql.Db, stinger.http.Current, std.sys.Clock, std.sys.Random } {
    fn list() -> Vec<Note> fails { http.Answered } {
        stinger.http.db(try sql"SELECT id, text, created_at FROM notes WHERE account_id = ${stinger.http.caller_id()} ORDER BY id DESC".query_as<Note>())?
    }

    fn add(input: Note.Input) -> Note fails { http.Answered } {
        stinger.http.valid(input)?
        stinger.http.db(try sql"INSERT INTO notes (id, account_id, text, created_at) VALUES (${stinger.http.new_id()?}, ${stinger.http.caller_id()}, ${input.text.trim()}, ${stinger.http.now()}) RETURNING id, text, created_at".returning_one<Note>())?
    }
}
```

What happens here:

- **The service is the API.** `@derive(http.Api)` makes its routes and reads and writes the JSON. The layer `Notes.Sql` does the work.
- **Each operation says who may call it**: `public`, `session` (signed in) or `admin` (super admins). The server does not start when one is missing.
- **Limits are written once**, on `Note.Input`. `valid` refuses what breaks them with 422 and a message for each field. The form on a page
  shows the same limits.
- **Values in `sql"…"` are parameters.** They are never pasted into the SQL.
- **Every query is limited to the caller** with `stinger.http.caller_id()`. Nobody else checks this
  for you, so test it: see [Testing](testing.md).
- **`stinger.http.db(…)`** turns a database error into the right answer: 404 for no row, 409 for a duplicate, 503 when the database is busy
  or away, and 500 for the rest. The cause goes to the log and never to the client.

To refuse something else, `fail stinger.http.problem(409, "note_locked", "This note is locked.")`. Programs compare the code, and people
read the text.

### Limits

These can stand in `@stinger.http.Input(…)`, several at once:

| | For | |
| --- | --- | --- |
| `required: true` | text | Not empty. Spaces alone do not count |
| `min: 2`, `max: 100` | text | The fewest and most characters. An empty text may break `min`, unless it is required |
| `email: true` | text | Looks like an address |
| `date: true` | text | A day that exists, as `2027-01-31` |
| `choices: "inside,terrace"` | text | One of these |
| `least: 1`, `most: 12` | `i64`, `f64` | The smallest and largest number |

```blood
@derive(std.Json, stinger.http.Input)
struct Booking.Input {
    @stinger.http.Input(required: true, min: 2, max: 100) name: str,
    @stinger.http.Input(required: true, email: true, max: 254) email: str,
    @stinger.http.Input(date: true) day: str = "",
    @stinger.http.Input(choices: "inside,terrace") place: str = "inside",
    @stinger.http.Input(least: 1, most: 12) people: i64,
    @stinger.http.Input(least: 0) budget: Option<f64> = .None,
    children: bool = false,
}
```

A field without a default has to be in the JSON, and one with a default may be left out. An `Option` of a number may be `null`. What no limit can
say, such as "the end is after the start", you check in the operation and answer with
`fail stinger.http.invalid([.{ field: "end", message: "must be after the start" }])`.

### Your own words for a database error

Let the database find duplicates and broken references, since it does so even when two requests arrive at once. Look at the error before
`stinger.http.db` gets it. These two belong to the projects and tasks of [the generator](generator.md):

```blood
fn create(input: Project.Input) -> Project fails { http.Answered } {
    stinger.http.valid(input)?
    let made = try sql"""
        INSERT INTO projects (id, account_id, name, status, notes, budget, created_at)
        VALUES (${stinger.http.new_id()?}, ${stinger.http.caller_id()}, ${input.name.trim()}, ${input.status}, ${input.notes}, ${input.budget}, ${stinger.http.now()})
        RETURNING $PROJECT_COLUMNS
        """.returning_one<Project>()
    if made is .Err(.UniqueViolation) { fail stinger.http.invalid([.{ field: "name", message: "is the name of another project" }]) }
    stinger.http.db(move made)?
}

fn delete(id: str) fails { http.Answered } {
    let deleted = try sql"DELETE FROM projects WHERE id = $id AND account_id = ${stinger.http.caller_id()}".exec()
    if deleted is .Err(.ForeignKeyViolation) { fail stinger.http.problem(409, "project_has_tasks", "Delete or move its tasks first.") }
    if stinger.http.db(deleted)? == 0 { fail stinger.http.problem(404, "not_found", "") }
}
```

`invalid` puts the message under the field of the form. `problem` is for what has no field. Both are the same on SQLite and PostgreSQL. Change the
generated check for `already_exists` too: the answer is `validation_failed` now.

## 3. Connect it

In `app/routes.blood`, add the mount to `Site`, and its handler to `Site.Live`:

```blood
@http.mount(path: "/api/notes")
fn notes(mut r: http.At<Notes.Http.Routes>) -> http.Response
```

```blood
layer Site.Live: Site needs { Screens, Todos, Notes } {
    …
    fn notes(mut r: http.At<Notes.Http.Routes>) -> http.Response { Notes.Http.handle(mut r) }
}
```

and its rules to `access_rules`:

```blood
for rule in stinger.http.rules("/api/notes", Notes.Http.contract(), Notes.access()) { all.push(rule.clone()) }
```

Then add `Notes.Sql` to `Resources` at the end of the file. The server and the tests stand on it.

Save, and `stinger dev` makes the table. In the browser's console, while signed in:

```js
await (await fetch('/api/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"Hello"}' })).json()
```

Next: [a page for it](pages.md).

## Errors

Every error is `application/problem+json`:

```json
{"status":422,"code":"validation_failed","title":"Unprocessable Content","detail":"Some fields are not valid.",
 "errors":[{"field":"text","message":"must not be empty"}],"request_id":"…"}
```

The `code` stays the same between versions. The `request_id` is also in the log and in the `X-Request-Id` header. Somebody who opens a broken
address in a browser sees a page instead.

## Changing tables

Never edit a migration that ran anywhere. Add another one with the next version.

```sh
stinger db status      # what is applied, and what is waiting
stinger db plan        # the SQL that would run, and how risky it is
stinger db migrate     # runs it, all of it or nothing
```

Each statement has a risk:

| | | |
| --- | --- | --- |
| `safe` | Adding a table, or a column with a default | Runs |
| `caution` | Loses nothing, but can block others or fail on existing rows | Runs |
| `unknown` | Stinger does not recognize it in full | Needs approval |
| `destructive` | Can lose data, or a name that running code uses | Needs approval |

`plan` prints the command that approves exactly this plan: `stinger db migrate --approve HASH`. If anything about it changes, the hash no longer
fits. `stinger dev` never approves for you, so saving a file cannot delete data.

The server itself never changes the tables. It does not start while a migration is waiting.

Two things are not possible yet: a SQLite migration that turns off `foreign_keys`, and PostgreSQL statements that cannot run in a
transaction, such as `CREATE INDEX CONCURRENTLY`.

## SQLite or PostgreSQL

Choose when you make the project. SQLite is one file and needs nothing else. It suits one server, and is the default. Choose PostgreSQL
for several servers. The SQL in `app/` is the same for both if you keep to what both know.
