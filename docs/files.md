# Files

Uploaded files are kept in a folder on the server's disk, `files` by default. Set `FILES_DIR` to put them elsewhere.

## The page

"Files" in the sidebar shows folders and files. People can upload with a progress bar, download, rename, delete and look at pictures. The line
`pages.append_cloned(stinger.files_page.Screens.pages(""))` in `app/routes.blood` puts it there.

## The API

| | |
| --- | --- |
| `GET /api/files?folder=` | What is in a folder |
| `POST /api/files/upload` | A form with up to 50 files named `file`, and `folder`. At most 100 MB |
| `GET /api/files/download?path=` | One file. With `inline=true`, pictures, sound, film and text are shown and not saved |
| `PUT /api/files/rename`, `DELETE /api/files` | |
| `POST /api/folders`, `DELETE /api/folders?path=` | |
| `GET /api/folders/download?path=` | A folder as a ZIP archive |

All of them need a signed-in person. **Each account has files of its own**, which nobody else sees here, administrators included. To let
everybody who is signed in work on the same files, and read, replace and delete every one, set `shared_files: true` in the `Config` in
`server/app.blood`. Changing it moves no files: shared ones are at the root of the folder, and those of an account in `accounts/ID/`.
Deleting an account leaves its files there.

An uploaded HTML page or script never runs as part of your app: it is sent as something to save.

## From your own code

```blood
fn report(csv: str) needs { stinger.files.Files } fails { stinger.files.Fault, stinger.files.BadKey } {
    let key = stinger.files.Key.parse("reports/2026.csv")?
    let _ = stinger.files.Files.put(key, csv, "text/csv")?
}
```

`get`, `list`, `copy` and `delete` work the same way. For something large there are `begin`, `append` and `finish`, and `read` for a piece
at a time. Add `stinger.files` to the `deps` in the manifest of the package that uses it, as `server/package.blood` does.

## Good to know

- Only put files into the folder through the app. They have a short header, so files you copy there by hand are not found.
- An upload is in memory as a whole while it arrives. Large uploads share 256 MB, so a server needs room for that.
- There is no limit on how much is stored in total.
- There is only the disk. Storage like S3 would be another layer of the same service, and nobody has written it yet.

To do without files, set `features: .{ files: false }` in `server/app.blood` and remove the line in `app/routes.blood`.
