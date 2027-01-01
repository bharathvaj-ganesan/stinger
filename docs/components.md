# The component kit

`stinger.ui` has the parts that pages are made of, in light and dark, for keyboards and phones. They are functions that take text
and give back HTML.

See them all, in every state, from your checkout of Stinger:

```sh
scripts/gallery.sh        # http://127.0.0.1:8090
```

Its source, `examples/gallery/parts.blood`, shows how each is called. `vendor/stinger/ui/README.md` in your project lists them by what
they are for.

## How calls look

What a component always needs comes first. Everything else is an option at the end:

```blood
stinger.ui.button("Save", stinger.page.click(Msg.Save))
stinger.ui.button("Delete", stinger.ui.opens("delete"), look: .Danger, icon: .Trash)
stinger.ui.submit("Add", busy: s.adding)
```

## Loading, failing, empty

Data that a page loads belongs into a `stinger.ui.Loaded`. You cannot draw it without saying what people see while it loads, when it
fails and when there is nothing:

```blood
stinger.ui.loaded_list(s.jobs, "the jobs", stinger.ui.empty("No jobs yet", "One appears here once it is started."),
    loading: stinger.ui.skeleton_list(5), retry: stinger.page.click(Msg.Reload)) { jobs => table_of(jobs) }
```

`s.jobs.take(reply.result())` stores an answer. When a reload fails, the old list stays and a line says so.

## Forms

```blood
stinger.ui.field("Email", stinger.page.limits(fields.email).set("value", s.email), stinger.ui.error_of(s.errors, "email"))
```

The label, the limits and the error belong together for screen readers without more work. `stinger.ui.form_problem(problem, ["email"])` shows
what the server refused and no field shows.

## Asking first

Draw the question once, and open it with a button:

```blood
stinger.ui.button("Delete", stinger.ui.opens("delete"), look: .Danger)
stinger.ui.confirm("delete", "Delete this note?", "Delete note", stinger.page.click(Msg.Delete), danger: true)
```

## Changing the look

Colors, sizes and radii are CSS variables at the top of `vendor/stinger/ui/stinger.css`. Set them again in `app/app.css`. Your rules always
win over those of the kit:

```css
:root { --primary: light-dark(#1d4ed8, #93c5fd); --radius-control: 0.5rem; }
```

Pages follow the light or dark setting of the system. A person can choose in Settings › Appearance.

The look is adapted from [Groot](https://github.com/AshikNesin/groot) by Ashik Nesin (MIT), and the icons are from
[Lucide](https://lucide.dev) (ISC).
