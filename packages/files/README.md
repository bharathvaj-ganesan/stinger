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

- **All files are in one space, as in Groot.** Whoever is signed in can read, replace and delete each of them. An app
  with users who must not do that needs routes of its own.
- Downloads are attachments. `inline=true` shows pictures, sound, film and plain text. Any other type, such as HTML, SVG,
  PDF, scripts and styles, is sent as `application/octet-stream`, so nothing stored can run in the app's origin.
- The upload is a request that a form on another site can send too. The session cookie has to be `SameSite`, or the
  origin has to be checked.
- There are no rate limits here, and no limit on how much is stored.

## On disk

`docs/Report.pdf` is the file `docs/%52eport.pdf@`. Each file starts with a short header (content type, version, time) and
then has the object's bytes, so one rename replaces everything about an object at once. Uploads are written in `.partial`
and synced before the rename. Opening the storage removes partial uploads older than a day. Files that were put there by hand are not objects.

Symbolic links below the root are not followed. Someone who can write to that folder while the app runs is trusted:
folders are checked just before they are used, since Blood has no `openat`. Losing power just after a deletion may bring the object back.

The system limits the whole path, to 1023 bytes on macOS and 4095 on Linux, and a capital letter or a byte outside ASCII
takes three. Linux has room for the longest key, and macOS refuses long ones with `TooLong`.

## What the server has to do

Blood 0.0.29 has three limits that shape this package:

- **It reads a whole body before a handler runs**, so an upload cannot be streamed to storage. The upload itself copies
  nothing: one of 99 MB took the process to 230 MB, because the server's buffer grows by doubling.
- **A response from a worker may have 16 MiB**, unless it is `http.Outcome.Pull`, which `stinger.http.serve` does not use yet.
  Such a response is chunked, without `Content-Length`.
- **`http.Form` does not read multipart forms**, so `multipart.blood` does.

`Sender` is how the API sends files. `Sender.Buffered(MAX_BUFFERED)` works with the server as it is and answers 501 to
downloads over 16 MB. `Sender.Streaming(.{})` has no limit and needs the server to use `seam.blood`:

1. Move `seam.blood` to `packages/http` and its namespace to `stinger.http`. In `sender.blood`, name the service
   `stinger.http.Streams`. Apps without files provide `stinger.http.Streams.None`.
2. A worker calls `outcome(http.dispatch(router, mut req), request)` in place of `http.Outcome.Reply(...)`, with
   `meta.request_id` from `try_submit`, and `Streams.close(request)` if the job can no longer be completed.
3. The `http.Exchange` gets `pull`, which calls `Streams.pull(flight.raw(), mut out)`, and `on_close`, which calls
   `Streams.close(meta.request_id)`.
4. `serve` provides `Intake.Bounded(bytes, seconds)`, with a few seconds more than `http.Config.idle_ms`. `check_head`
   asks `Intake.admit` for each body over 1 MB, and for each chunked one with the largest limit of any route, and answers
   503 when it refuses. `try_submit` calls `arrived`, and the worker calls `release` once it has dropped the request.
   **Without this, each of 1024 connections can have 100 MB in memory, signed in or not.**
5. `pull` runs on the one thread that serves all connections, and reads 64 KB from disk each time. That is quick on a local
   disk. On a slow network disk it holds up everyone.
6. `http.Config.idle_ms` is how long a whole request may take. Its 60 seconds are too few for 100 MB over a slow line.

`streaming_tests.blood` has the steps 2 and 3 as a layer, `Streamed`.

## Adding a layer

A new layer, such as one over Cloudflare R2, implements `Files` and runs `storage_behaves` and `busy_key_behaves` from
`contract_tests.blood`. `read` is a ranged get on the condition that the version is the same, and `begin` to `finish` a multipart upload.
