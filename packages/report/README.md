# stinger.report

Sends what an app logs to where somebody looks: logs to an OpenTelemetry collector, errors to Sentry, and a word to
Pushover when a production server starts. Each part is off until its variables are set.

```blood
let (settings, problems) = stinger.report.Settings.from_env("notes", environment)
for problem in problems { std.Log.warn(problem) }
let reports = stinger.report.Reports.new(settings)
defer reports.close()

provide { tls.awslc.Sys, tls.awslc.Live, http.DnsLookup, http.Client.Reactor(settings.client()) } {
    stinger.report.with_reports(reports) { =>
        provide { stinger.report.Collect(reports, .Info), stinger.log.Trail.Live, stinger.log.WithSteps, stinger.log.Redact } {
            // The app, with an http.Client of its own.
        }
    }?
}
```

`Collect` stands left of `WithSteps` and `Redact`, so that it gets records without secrets. The `std.Log` and the
`http.Client` around `with_reports` belong to its workers: that log must write without `Collect`, or the reports would
report themselves. `settings.client()` allows private addresses, and plain HTTP when an address asks for it, because these
addresses come from the owner. Do not give that client to the app.

## Variables

| Variable | Meaning |
| --- | --- |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | The collector, such as `http://localhost:4318`. `/v1/logs` is added |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | The whole address for logs. It wins |
| `OTEL_EXPORTER_OTLP_(LOGS_)PROTOCOL` | `http/protobuf`, the default, or `http/json`. gRPC is not supported |
| `OTEL_EXPORTER_OTLP_(LOGS_)HEADERS` | `name=value,name2=value2`, for tokens |
| `OTEL_EXPORTER_OTLP_(LOGS_)TIMEOUT` | Milliseconds for one request, 10 000 by default |
| `OTEL_SERVICE_NAME`, `OTEL_RESOURCE_ATTRIBUTES` | Who sends. The name is the app's by default |
| `OTEL_LOGS_EXPORTER=none`, `OTEL_SDK_DISABLED=true` | Keep it off |
| `SENTRY_DSN` | Turns on error reports |
| `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` | The version, and another name for the environment |
| `PUSHOVER_USER_KEY`, `PUSHOVER_API_TOKEN` | Turn on notes. The one about the start is for the environment `production` |

A variable that is set wrong turns off its own part and is named in `problems`.

## What is sent

**Logs** from the given level up: the message, the level, every field as an attribute, and the trace if there is one. The
`cause` of an error becomes `exception.message`. The steps before an error are left out.

**Errors** as Sentry events: what failed, where, its cause, the request with its id, the caller's id, and the steps before
it as breadcrumbs. Blood has no stack trace, so errors are grouped by where they come from, the route, the status and their
words, without the words that have digits in them.

**Notes** with `reports.note(..)`. The one about the start is sent when `stinger.http` logs that it is listening.

## What it costs the app

Logging puts a record in a queue and never waits. The queues hold 2048 log records, 100 errors and 16 notes, and no more
than 16 MB of text each. What does not fit is dropped and counted in `reports.stats()`.

One worker for each place sends off the request path: up to 512 log records at once, every two seconds. A request that fails
on the way, or with 408, 429 or 5xx, is kept and repeated after one second, then two, up to a minute, or as long as the other
side asks. Any other refusal drops it. A note is given up after three attempts. The log gets one line when a place stops
working and one when it works again.

When the app returns, what is queued is sent within `flush_ms`, five seconds by default. After that a request is broken off
and the rest is counted as dropped.

Groot drops the batches of a collector that is down. Here they wait, and only the overflow is lost. A collector that took a
batch but answered too late gets it twice.

## Not verified against real services

There were no accounts. Check once with a real collector for each protocol, a Sentry project (grouping, breadcrumbs, the
rate limit headers) and a phone.

## Credits

The variables, the batches and the note are after [Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, MIT. The
encoding of logs as protobuf is Blood's `otel`.
