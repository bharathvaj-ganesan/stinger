# stinger.shell

The app around its pages: sidebar, account menu, command menu and settings. The layout follows the shell of
[Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, which is MIT licensed.

## A page

A page is declared once, on the operation that answers it. That makes its route, its access rule, its place in the
navigation and its command.

```blood
@derive(http.Api, stinger.http.Declared, stinger.shell.Pages)
service Screens {
    @http.get(path: "/") @stinger.http.session
    @stinger.shell.page(label: "Todos", icon: .Done, primary, words: "tasks list")
    fn todos() -> http.Response fails { http.Answered }

    @http.get(path: "/jobs") @stinger.http.admin
    @stinger.shell.page(label: "Jobs", icon: .Clock)
    fn jobs() -> http.Response fails { http.Answered }

    // Without a place in the navigation. It belongs to "Jobs", because its path is below that.
    @http.get(path: "/jobs/{id}") @stinger.http.admin
    fn job(id: str) -> http.Response fails { http.Answered }
}
```

| In `page(...)` | |
| --- | --- |
| `label` | What it is called |
| `icon` | One of `stinger.ui.Icon` |
| `primary` | In the sidebar. The others are in the account menu, and all are commands |
| `full` | Brings its own frame: no sidebar on it or below it |
| `shortcut` | Keys that open it from anywhere, such as `"mod+,"`. `mod` is ⌘ on a Mac and Ctrl elsewhere |
| `words` | More words that find it |

A page that is marked `@stinger.http.admin` is for administrators. Others do not see it, and the browser never hears of it.

The handler opens the page at its path, with what it starts from:

```blood
fn todos() -> http.Response fails { http.Answered } {
    stinger.shell.open("/", TodosPage { todos: stinger.ui.Loaded.ready(todos) })?
}
```

Its layer needs `stinger.shell.Shell`, `stinger.page.Assets`, `sql.Db` and `stinger.http.Current`. A page without anything
to do in the browser is `stinger.shell.open_plain(path, title, content)?`.

The page is a `stinger.page.Page` and draws what goes into `<main>`, usually a `stinger.ui.page(title, content, ...)`. It
knows nothing of the shell. It needs its line in `in_browser` of `app/routes.blood`, like every page:

```blood
if t.is<TodosPage>() { return t.run<TodosPage, TodosPage.Msg>(TodosPage.on) }
```

A package that brings pages (`/admin`, files) declares them in a service of its own, opens them the same way, and the app
joins the lists. It may also bring its own WebAssembly: `stinger.shell.open_from(path, state, "admin.wasm")?`, with the
file in `stinger.page.ASSET_NAMES` and in `cli/web.blood`. That keeps the app's own small.

## The app

```blood
fn shell() -> stinger.shell.Config {
    let pages = Screens.pages("")
    pages.append_cloned(stinger.settings.Settings.pages(""))
    .{
        brand: "Shop", pages, sections: stinger.settings.Settings.sections(""),
        commands: [.{ label: "New todo", path: "/?new", icon: .Plus, suggested: true }],
    }
}

provide { stinger.shell.Shell.Of(shell()), Screens.Live, ... }
```

`commands` are entries of the command menu beside the pages. They open an address. `suggested` ones, and the primary
pages, are first while nothing is typed.

## What a page can use

- `cmds.say(.{ title: "Saved" })` shows a toast. One with `failed: true` stays until it is closed.
- `stinger.shell.Doing` in the state runs an action once at a time, and says how it went in words:

  ```blood
  .Delete { id } => if s.doing.start(id) { cmds.call(TODOS.delete(id), { move reply => Msg.Deleted { id: id.clone(), reply } }) },
  .Deleted { id, reply } => if s.doing.end(id, reply, mut cmds, done: "Todo deleted", failed: "The todo is still there").is_some() { ... },
  ```

  `s.doing.is(id)` is for the `busy` of a button. `settle` in place of `end` says nothing, for a form that shows the error.
- To ask first, draw a `stinger.ui.confirm` and open it with `stinger.ui.opens(id)`. Its button sends the message.
- `stinger.ui.Loaded` and `loaded_list` for what a page loads.
- Filters in the address: a struct that derives `http.Query` and `std.Json`, in the handler as `@http.query_struct(filters)`,
  and `cmds.address(stinger.page.address("/todos", s.filters))` when it changes.
- `stinger.page.on_return(Msg.Reload)` on an element sends a message when the person comes back after a while.
- `cmds.visit(path)` opens another page, `cmds.leave(url)` another site.

## The settings

A section is a page at an address of its own, in a service that derives `stinger.shell.Sections`:

```blood
@http.get(path: "/settings/billing") @stinger.http.session
@stinger.shell.section(label: "Billing", group: "Team", icon: .File, text: "What you pay.", words: "money plan", finds: "Card, Invoices")
fn billing() -> http.Response fails { http.Answered }
```

`finds` are the single settings that the search finds. `Config.sections` has the sections in order: add some, leave some
out or move them. The shell draws the title, so the page draws only what is below it.

## How it works

The server draws everything. What goes on in the browser are separate parts of the document (`stinger.page.part`), which
know nothing of each other: the page, from `app.wasm`, and the command menu and the search of the settings, from
`shell.wasm`. The standard settings are in `settings.wasm`. The browser only gets
`shell.wasm` when somebody uses one of them.

What a page costs in the browser, compressed with brotli, in the example app: 105 KB for the todos and 144 KB for a section
of the settings, each with the styles and scripts, which are 15 KB and come once. The command menu adds 101 KB on first use.
