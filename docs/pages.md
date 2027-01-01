# Pages and typed calls

A page is three things in Blood: a **state**, the **messages** that change it, and a function that **draws** it.

The server draws the first state, so the page is complete before any script runs. Then the browser runs the same code as
WebAssembly. After each message it draws again, and changes only what is different on the screen.

## A page for the notes

This is `app/notes_page.blood`, for the resource from [the last page](resources-and-migrations.md):

```blood
/// The page of the notes.
namespace app

@derive(std.Json)
struct NotesPage { notes: Vec<Note>, draft: str = "", error: str = "", doing: stinger.shell.Doing = stinger.shell.Doing.none() }

@derive(std.Json)
enum NotesPage.Msg { Draft { text: str }, Add, Added { reply: stinger.page.Reply<Note> } }

const NOTES: Notes.Calls = Notes.Calls { base: "/api/notes" }

fn NotesPage.on(mut s: NotesPage, move msg: NotesPage.Msg, mut cmds: stinger.page.Commands<NotesPage.Msg>) {
    match move msg {
        .Draft { text } => { s.draft = text; s.error = "" },
        .Add => if s.doing.start("add") {
            cmds.call(NOTES.add(Note.Input { text: s.draft.clone() }), { move reply => NotesPage.Msg.Added { reply } })
        },
        .Added { reply } => match s.doing.settle("add", reply) {
            .Ok(note) => { s.notes.insert(0, note) ?? (); s.draft = ""; cmds.say(.{ title: "Note added" }) },
            .Err(p) => s.error = if p.errors.is_empty() { stinger.ui.reason(p) } else { stinger.ui.error_of(p.errors, "text") },
        },
    }
}

impl stinger.page.Page for NotesPage {
    fn name() -> str { "notes" }

    fn title(s: Self) -> str { "Notes" }

    fn draw(s: Self) -> html.Html {
        let typed = stinger.page.input({ text => NotesPage.Msg.Draft { text: text.clone() } })
        let limits = stinger.page.limits(Note.Input.fields().text).set("value", s.draft)
        let notes = stinger.ui.list("Your notes", [stinger.ui.list_row(n.id, stinger.ui.item(n.text, text: n.created_at.clone())) for n in s.notes])
        let content = html"""
            <form class="stack" ${stinger.page.submit(NotesPage.Msg.Add)}>
            ${stinger.ui.field("New note", limits, s.error, on: .Some(typed))}
            <div>${stinger.ui.submit("Add", busy: s.doing.is("add"))}</div>
            </form>
            ${if s.notes.is_empty() { stinger.ui.empty("No notes yet", "Write the first one above.") } else { stinger.ui.card(notes, flush: true) }}
            """
        stinger.ui.page("Notes", content, width: .Narrow)
    }
}
```

Connect it in two places. In `app/routes.blood`, declare it in `Screens`, next to the todos:

```blood
@http.get(path: "/notes") @stinger.http.session
@stinger.shell.page(label: "Notes", icon: .Edit, primary)
fn notes() -> http.Response fails { http.Answered }
```

and open it in `Screens.Live`, whose `needs` gets `Notes` too:

```blood
fn notes() -> http.Response fails { http.Answered } { stinger.shell.open("/notes", NotesPage { notes: Notes.list()? })? }
```

In `app/browser.blood`, add a line so that it goes on in the browser:

```blood
if t.is<NotesPage>() { return t.run<NotesPage, NotesPage.Msg>(NotesPage.on) }
```

Save, and "Notes" is in the sidebar.

## The frame around pages

`stinger.shell` draws the sidebar, the account menu, the command menu (⌘K or Ctrl+K) and the settings. A page draws only what goes into the
middle. What you write in `@stinger.shell.page(…)` puts it into all of them:

| | |
| --- | --- |
| `label`, `icon` | What it is called |
| `primary` | In the sidebar. Otherwise it is in the account menu |
| `shortcut` | Keys that open it, such as `"mod+,"`. `mod` is ⌘ on a Mac and Ctrl elsewhere |
| `words` | More words that find it in the command menu |

Without that line, a page has an address but no place in the menus. A page with `@stinger.http.admin` is invisible to everybody else.

The function `shell()` in `app/routes.blood` says which pages and which sections of the settings your app has. Leave out the lines of those
you do not want. `vendor/stinger/shell/README.md` shows how to add a section of your own.

## Typed calls

`@derive(stinger.page.Calls)` on a service writes one function for each operation, with the same parameters and the same
answer. `NOTES.add` is one. When you change the service, a page that no longer fits does not compile.

`on` cannot wait or talk to the network itself. It asks with `cmds.call(request, { move reply => Msg })`, and the answer arrives
as another message. That closure may only put the reply into a message: it runs at once, before there is an answer.

`reply.result()` is the value or the problem. A problem with status 0 means that no answer arrived.

What else `on` can ask for:

| | |
| --- | --- |
| `cmds.say(.{ title: "Saved" })` | A short message in the corner. With `failed: true` it stays until it is closed |
| `cmds.visit("/notes")` | Another page |
| `cmds.address("/?show=open")` | Another address for the same page, for filters that survive a reload |

`stinger.shell.Doing` remembers what is on its way. `start(key)` is false while the same thing already runs, so a double click does
nothing twice, and `is(key)` tells a button that it is busy.

## Events

| | |
| --- | --- |
| `stinger.page.click(msg)` | On a button |
| `stinger.page.submit(msg)` | On a form, in place of the browser's own request |
| `stinger.page.input({ text => msg })` | On a text field or select. Draw the value from the state |
| `stinger.page.on_return(msg)` | When the person comes back to the page after a while |
| `stinger.page.every(seconds, msg)` | Again and again, for something that changes by itself |

## Good to know

- **All of the state is sent to the browser**, where anybody can read it. Keep secrets out.
- **Nothing inline.** The page's policy blocks inline scripts and styles. Styles go into `app/app.css`.
- **Lists need keys.** `list_row` and `row` take one. In your own HTML, put `data-key` on rows that come and go, so each keeps its place
  and its focus.
- **Links** between pages do not load everything again, and the back button works.
- **Without scripts** people can read a page and use forms that the browser sends. Messages need scripts.
- **In `draw`, options need their own copy** of text that belongs to the state: `text: n.created_at.clone()`.

`html"""…"""` escapes every value. To draw without writing HTML, use [the components](components.md).
