# Logs and error reports

The server writes one line of JSON for each thing that happens, to standard error:

```json
{"ts":"…","level":"info","target":"stinger.http","msg":"request","fields":{"request_id":"…","method":"GET","route":"/api/todos","status":200,"duration_us":310,"caller":"…","cause":""}}
```

Each request has one line, with its `request_id`, who called, and the cause if it failed. The query of an address is left out, because it may
hold secrets.

## Your own lines

```blood
std.Log.log(.Info, "shop", "order paid", [.Str("order", id)])
```

With `stinger.log.Trail.add("shop", "asked the bank", [.Str("order", id)])` you note a step. It is written only if the request ends in an error,
so you can see what led there.

To say why you answered with an error, without telling the client: `stinger.http.Current.explain("the bank said no")`.

**Secrets** that Stinger recognizes, such as passwords, tokens and keys in known forms, are replaced before a line is written. It cannot
recognize every secret. Do not log them.

## Errors in the app itself

Warnings and errors are also kept in the database, so that super admins find them in [the internal area](admin-and-settings.md): grouped by cause,
with the steps before each. They go after 14 days for log lines and 90 days for errors.

## Sending them elsewhere

`stinger.report` sends logs to an OpenTelemetry collector, errors to Sentry, and a note to your phone through Pushover when a production server starts. It is
in every project but not connected. `vendor/stinger/report/README.md` says how, and which variables turn each part on. It was tested
against stand-ins, and never with a real collector, Sentry or Pushover account.
