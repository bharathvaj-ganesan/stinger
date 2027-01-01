# stinger.ui

Components for pages: functions that take text and return `html.Html`. They draw the same on the server and in the browser,
escape what they are given, and keep no state of their own.

```blood
impl stinger.page.Page for JobsPage {
    fn name() -> str { "jobs" }
    fn title(s: Self) -> str { "Jobs" }

    fn draw(s: Self) -> html.Html {
        let jobs = stinger.ui.loaded_list(s.jobs, "the jobs", stinger.ui.empty("No jobs yet", "A job appears here once it is started."),
            loading: stinger.ui.skeleton_table(3, 5), retry: stinger.page.click(Msg.Reload)) { jobs =>
            stinger.ui.table("Jobs", [stinger.ui.column("Name"), stinger.ui.column("State"), stinger.ui.column("Runs", right: true)],
                [stinger.ui.row(j.id, [html"${j.name}", stinger.ui.status(j.state), html"${j.runs}"]) for j in jobs])
        }
        let content = html"${stinger.ui.card(jobs, flush: true)}${stinger.ui.toasts(s.toasts, { id => stinger.page.click(Msg.Heard { id }) })}"
        stinger.ui.app("Shop", s.email, stinger.ui.page("Jobs", content,
            actions: stinger.ui.button("Start a job", stinger.page.click(Msg.Start), icon: .Plus, busy: s.starting)))
    }
}
```

Labels after the last argument fill the options of a component, so `look: .Outline` needs no struct. `blood show --docs
stinger.ui.button` explains one, `blood map --sig 'stinger.ui.*'` lists them all, and `scripts/gallery.sh` shows them.

| For | Use |
| --- | --- |
| The frame | `app`, `focus`, `page`, `trail`, `section`, `card` |
| Actions | `button`, `submit`, `link_button`, `menu`, `context_menu`, `tip` |
| A form with names | `field`, `area`, `select`, `check_field`, `toggle_field`, `radio_field`, `form_problem`, `error_of`, `problem` |
| A choice in the page's state | `checkbox`, `toggle`, `radios`, `toggle_group`, `tabs`, `search_select` |
| Pages that belong together | `tab_links` |
| Data | `table`, `list`, `item`, `facts`, `stat`, `stat_filter`, `stat_link`, `pagination`, `pagination_here`, `status`, `badge` |
| Data on its way | `Loaded` with `loaded` or `loaded_list`, `skeleton_list`, `skeleton_table`, `skeleton_card`, `spinner`, `progress` |
| Nothing, or a failure | `empty`, `failed`, `alert` |
| Over the page | `dialog`, `confirm`, `opens`, `closes`, `toasts` |
| Text | `meta`, `code`, `code_block`, `keys`, `label`, `unseen`, `icon`, `collapsible` |

## Choosing

- **Loaded data** lives in the state as `stinger.ui.Loaded<T>`. `s.jobs.take(reply.result())` stores an answer, and a failed
  reload keeps what was there. There is no way to draw it without saying what loading, a failure and nothing look like.
- **A dialog** that only informs or asks is opened by a button: `button("Delete",
  stinger.ui.opens("delete"))`. One whose content the page must prepare or close has `open` and `close`. Draw both all the
  time, so that the focus finds its way back.
- **A form that the browser sends by itself** uses the `_field` functions, which are real inputs. A page that keeps a choice
  in its state uses `checkbox`, `toggle` and `radios`, which only ever show that state.
- **An ID** (`id` of menus, dialogs, tabs and search selects) is unique on the page. Put the key of the row into it.

## The files

`stinger.css` is in the cascade layer `stinger`, so any rule of the app wins. All colors and sizes are the custom properties at
its top: change them in `:root` of `app.css`.

`ui.js` adds arrow keys, typing to find, search, right clicks, tooltips, fading toasts and the theme to what the browser
does by itself. It belongs into `app.js`, after that of `stinger.page`. Without it the page still reads well: menus and dialogs
open, and forms are sent.

`theme_choice()` lets a person choose light or dark. The choice is the cookie `theme`. A server that writes
`<html data-theme="${stinger.ui.theme_of(cookies)}">` paints it right the first time; otherwise `ui.js` corrects it a moment
after.
