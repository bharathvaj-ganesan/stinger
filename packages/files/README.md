# stinger.files

File storage: one service, `Files`, with layers for a folder on disk and for memory, and an HTTP API for signed-in
callers.

```blood
provide { stinger.files.Files.Disk("data/files") } {
    let key = stinger.files.Key.parse("reports/2026.csv")?
    let object = Files.put(key, "a,b\n", "text/csv")?      // also Files.get, Files.copy
    let page = Files.list(.{ prefix: "reports/", by_folder: true })?
}
```

For something large, `Files.begin`, `append` and `finish` write it in pieces, and `Files.read` reads a piece at a time.
An object has a `version` that is new with every write. `read` fails with `Changed` instead of mixing two versions.

## The API

`Api` has these routes, all for a signed-in caller. An app mounts it where it likes and adds
`stinger.http.rules(mount, Api.Http.contract(), Api.access())`.

| Route | What |
| --- | --- |
| `GET /files?folder=&cursor=&limit=` | One folder level |
| `POST /files/upload` | A form with up to 50 files named `file`, and `folder`. At most 100 MB |
| `GET /files/download?path=&inline=` | A file. `Range`, `ETag` and conditions work |
| `DELETE /files` | `{"paths": [...]}` |
| `PUT /files/rename` | `{"from", "to"}`. Replaces what is at `to` |
| `POST /folders` | `{"path"}`. Writes `.keep`, which listings leave out |
| `GET /folders/download?path=` | A ZIP archive, of everything without `path` |
| `DELETE /folders?path=` | Everything in the folder |

- **Each account has files of its own**, at `accounts/ID/` in the storage. The API shows that folder as the root, and
  nothing else, to administrators as well. `stinger.files.Space.Live(shared: bool)` decides it: with `true` all callers share
  one space, as in Groot, and each can read, replace and delete everything. In an app with `stinger.start` this is
  `shared_files: true` in its `Config`. Another rule, such as a folder for each team, is another layer of `Space`.
- Changing between the two moves nothing: files that were shared stay at the root of the storage.
- Downloads are attachments. `inline=true` shows pictures, sound, film and plain text. Any other type, such as HTML, SVG,
  PDF, scripts and styles, is sent as `application/octet-stream`, so nothing stored can run in the app's origin.
- A form on another site can send an upload. `stinger.http.Stack` refuses it when it comes with a cookie.
- There are no rate limits here, and no limit on how much is stored.

## On disk

`docs/Report.pdf` is the file `docs/%52eport.pdf@`. Each file starts with a short header (content type, version, time) and
then has the object's bytes, so one rename replaces everything about an object at once. Uploads are written in `.partial`
and synced before the rename. Opening the storage removes partial uploads older than a day. Files that were put there by hand are not objects.

Symbolic links below the root are not followed. Someone who can write to that folder while the app runs is trusted:
folders are checked just before they are used, since Blood has no `openat`. Losing power just after a deletion may bring the object back.

The system limits the whole path, to 1023 bytes on macOS and 4095 on Linux, and a capital letter or a byte outside ASCII
takes three. Linux has room for the longest key, and macOS refuses long ones with `TooLong`.

## Large files and the server

```blood
provide {
    stinger.files.Files.Disk("data/files"), stinger.files.Sender.Streaming(.{}), stinger.files.Space.Live(false), stinger.files.Api.Live, ...
} { stinger.http.serve(8080)? }
```

`Sender.Streaming` is the one to use with `stinger.http.serve`: it reads 64 KB at a time, so a download takes no memory to
speak of. An app without it provides `stinger.http.Streams.None`. `Sender.Buffered` builds the whole body in memory and is
for tests without a server.

- **A stream has no `Content-Length`**, so browsers cannot show how much is left.
- **Streams are read on the one thread that serves all connections.** That is quick on a local disk. On a slow network disk it
  holds up everyone.
- **An upload is in memory as a whole** before the handler sees it, since Blood 0.0.29 reads bodies that way. One of
  100 MB takes about 230 MB for a moment. `stinger.http` keeps that in bounds, and `packages/http/bodies.blood` says how:
  - All bodies over the default limit share `max_body_memory`, 256 MB. Only bytes that have arrived count.
  - When it is full, the address with the most in it loses its slowest upload. The client sees the connection end.
  - Who uploads too much at once from one address gets 503.
  - They must declare their size. Without `Content-Length` the answer is 411.
  - They may take as long as they need, unless they stay below 16 KB a second for 30 seconds. All other requests have
    60 seconds to arrive.

  The server knows addresses only with `serve_with_peers`. With `serve`, or behind a proxy, everyone shares one address, and
  someone who really sends a lot can slow the uploads of others. Let the proxy limit that.

## Adding a layer

A new layer, such as one over S3, implements `Files` and runs `storage_behaves` and `busy_key_behaves` from
`contract_tests.blood`. `read` is a ranged get on the condition that the version is the same, and `begin` to `finish` a multipart upload.
