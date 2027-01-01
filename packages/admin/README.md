# stinger.admin

The server side of the internal area that every Stinger app has for the people who run it: stored errors, recent logs, the state of
the system and numbers for a front page. It has nothing to do with users or business records. All routes are for administrators.

## Connect it

1. Put `stinger.admin.schema_1()` in a migration of the app.
2. Provide the layers. In the log, [`Capture`](capture.blood) stands where a layer that writes would, before `WithSteps` and `Redact`.

   ```blood
   std.Log.Null, log.Stderr(.{ format: .Json }), stinger.admin.Inbox.Live(2000), stinger.admin.Capture,
   stinger.log.Trail.Live, stinger.log.WithSteps, stinger.log.Redact,
   ...
   stinger.admin.Extras.None, stinger.admin.Admin.Live(.{ name: "shop", version: "1.4.0", build: commit, migrations: migrations() }),
   ```
3. Mount `Admin.Http.Routes`, for example at `/admin/api`, and add `stinger.http.rules("/admin/api", Admin.Http.contract(), Admin.access())`.
4. Run the server inside `capturing`, in a function of its own:

   ```blood
   fn serve() needs { http.App, stinger.http.Guarded, stinger.http.Streams, stinger.admin.Inbox, sql.Db, std.sys.Host, std.Log, std.tasks.Tasks }
       fails { std.sys.IoError, stinger.http.BadRoutes } {
       stinger.admin.capturing(.{}) { stinger.http.serve(8080, .{})? }?
   }
   ```
5. Call `stinger.admin.cleanup()` from a periodic job, for an app that logs little. A busy one cleans up by itself.

## Routes

| Route | Answer |
| --- | --- |
| `GET /overview` | Numbers, health checks, and whether all is well |
| `GET /system` | Version, build, start, uptime, memory (Linux only), database kind, version, size and migrations, checks |
| `GET /errors?state=&q=&after=` | Errors by when they last happened. `state` is `open` (default), `resolved` or `all` |
| `GET /errors/{id}` | One error with its last 20 occurrences, their fields and steps |
| `POST /errors/{id}/resolve`, `POST /errors/{id}/reopen`, `DELETE /errors/{id}` | |
| `GET /logs?level=&q=&request_id=&after=` | Warnings and errors, newest first |

Lists have 50 entries. Pass `next` of one page as `after` to get the following one.

## What it does

- **Grouping.** Errors are one if route, program part, status and message are the same, after every word with a digit in it and every
  text in double quotes is replaced. The message of a failed request is its cause, as `Current.explain` gave it. An ID of letters only
  makes another error: put such names in double quotes.
- **Capturing.** A request only copies the record into a queue of fixed size, which also has a limit in bytes. One thread writes batches
  four times a second. A full queue drops what comes and counts it. Records go to the other layers of the log in any case.
- **A database that is away.** Records wait in the queue, and the writer asks less and less often, up to every 30 seconds. What the writer
  logs itself is never captured. If the database is still away when the program ends, what waits is lost, and the log says how many.
- **The end.** `capturing` writes what is left when the server has stopped. A second signal ends the process at once, without that.
- **Secrets.** Everything is redacted once more before it is stored, whatever the order of the layers. See `stinger.log` for what that
  can and cannot know.
- **Limits.** `Keep` has them: 10,000 log lines for 14 days, 1000 errors for 90 days, 20 occurrences each. The tables can go about 1200
  rows over between two cleanups.
- `resolve` does not bring an error back for records that were logged before it and written after it.

## Adding to the area

Other packages add numbers and health checks with a layer around `Extras`, for example failed jobs. Its documentation has an example.
Such a layer must not fail: it leaves out what it does not know.
