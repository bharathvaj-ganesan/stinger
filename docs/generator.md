# The generator

`stinger generate resource` adds a table with its API, its page, its AI tools and its tests, and connects all of it. Run it in
your project:

```sh
stinger generate resource project name:text:max=100:unique 'status:choice(active,on_hold,done)' 'notes:longtext?' 'budget:int?:min=0'
stinger generate resource task title:text 'project:ref(project)' 'due:date?' done:bool
stinger test
stinger dev        # makes the tables, and serves /projects and /tasks
```

Name one of them: `project` becomes the table `projects` and the page `/projects`. Where the plural is another one, say it:
`person … --plural people`. Put quotes around fields with `?` or `()`, which the shell would read itself.

## Fields

A field is `name:type`, then `?` if it may stay empty, then its limits.

| Type | In the form | Limits |
| --- | --- | --- |
| `text` | A line, 200 characters unless `max` says otherwise | `min=`, `max=`, `unique` |
| `longtext` | Several lines, 10,000 characters | `min=`, `max=` |
| `int` | A whole number | `min=`, `max=`, `unique` |
| `number` | A number | `min=`, `max=` |
| `bool` | A checkbox | |
| `date` | A date, kept as `2027-01-31` | |
| `choice(a,b,c)` | A select, and a filter above the list | |
| `ref(project)` | A select with the caller's projects | |

- At least one field is a `text`. The first one names the thing in lists and messages.
- `unique` is for each person: two people may use the same name.
- What is referred to must exist, and belong to the caller. It cannot be deleted while something needs it. If the field is optional, it is
  emptied instead. The select offers the first 1,000.

## What you get

| | |
| --- | --- |
| `app/projects.blood` | The limits, the API and its queries, all of them limited to the caller |
| `app/projects_page.blood` | The page: list, search, filters, a form to add and change, and deleting |
| `app/projects_tools.blood` | What [AI clients](mcp.md) can do |
| `app/projects_checks.blood`, `app/projects_page_tests.blood` | The tests of the API, on your database, and of the page |
| `app/migrations.blood`, `app/routes.blood`, `app/testing.blood` | One more entry in each list |

The code is yours. Nothing reads it again or writes over it, so change it as you like. To change the table later, write a
[migration](resources-and-migrations.md#changing-tables), and then the struct, the queries and the form.

## When it refuses

`--dry-run` says which files it would write. Everything is worked out before the first file is written. It writes nothing if

- a name is malformed, a word of Blood or SQL, or taken by your app or by the framework,
- a file exists already,
- a place in `routes.blood`, `migrations.blood` or `testing.blood` no longer looks as `stinger new` made it. It says which place. Restore
  it, or connect the resource [by hand](resources-and-migrations.md).

To take a resource out again before its migration ran anywhere, use `git checkout` on the three changed files and delete the new ones.
