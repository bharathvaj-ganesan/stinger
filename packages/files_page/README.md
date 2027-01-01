# stinger.files_page

The file browser for `stinger.files`: folders, uploads with progress, downloads, rename, delete and a look
at pictures. What it offers follows the storage page of [Groot](https://github.com/AshikNesin/groot) by
Ashik Nesin (MIT).

An app that has mounted `stinger.files.Api` turns it on with one entry in its list of pages:

```blood
@http.get(path: "/files") @stinger.http.session
@http.query_params(folder)
@stinger.shell.page(label: "Files", icon: .Folder, primary)
fn files(folder: Option<str>) -> http.Response fails { http.Answered }
```

```blood
fn files(folder: Option<str>) -> http.Response fails { http.Answered } {
    let page = stinger.files_page.load("/api", "/files", folder ?? "")
    stinger.shell.open_from<Shop, stinger.files_page.FilesPage>("/files", stinger.shell.person()?, page, stinger.files_page.PROGRAM)
}
```

The page is a program of its own, `files.wasm`, which the browser gets when somebody opens the page. It is
built from `stinger.files_page.turn`, and `files.css` goes after the styles of the shell.

`scripts/files.sh` serves it on a folder of this machine, and with `CHECK=1` uses it in Chrome.

## How it behaves

- The folder is in the address, so a link, a reload and the back button find it. While files are on their
  way a folder opens without leaving the page, because leaving would break them off.
- Each file is a request of its own, two at a time, so it has its own progress and fails alone. A file
  whose name is taken waits for a yes, since the server would replace the old one.
- A new name that something on screen has is refused. One that is further down the list is not known to
  the page, and the server replaces that file.
- Only files on screen can be selected, and "Select all" means those.
- The browser shows what the server lets it: pictures here, text in a tab. Everything else is saved.
