# stinger.jobs

Background jobs in the app's own database: typed, retried, scheduled, and run beside the HTTP server. There is no broker. The
queue is a table, and any number of processes may work on it. `blood show --docs NAME` has the details of each name.

**A job can run more than once.** A process can die after the work is done and before that is written down, and then the job runs
again. Write every handler so that running it twice does no harm: check what is already done, use `INSERT .. ON CONFLICT`, or pass
`run.job_id` to a service that accepts an idempotency key.

## Declaring jobs

The operations of a service are the jobs, and its layer has the handlers.

```blood
@derive(std.Json)
struct Digest { account: str, days: u64 = 7 }

@derive(stinger.jobs.Jobs)
service Mail {
    @stinger.jobs.job(retries: 5, retry_delay_seconds: 30, timeout_seconds: 60)
    fn digest(input: Digest, run: stinger.jobs.Run) -> Sent fails { http.Error, sql.Error }

    @stinger.jobs.job(cron: "0 3 * * *", time_zone: "Asia/Kolkata")
    fn sweep()
}

layer Mail.Live: Mail needs { sql.Db, http.Client, std.sys.Clock, std.Log } {
    fn digest(input: Digest, run: stinger.jobs.Run) -> Sent fails { http.Error, sql.Error } {
        run.log(.Info, "Sending", [.Uint("days", input.days)])
        ...
    }
    fn sweep() { ... }
}
```

| Setting | Default | |
| --- | --- | --- |
| `name` | the operation | Stored with every job. Two jobs with one name keep the program from starting |
| `retries` | 3 | After the first attempt |
| `retry_delay_seconds` | 60 | Doubles with each retry, up to a day |
| `timeout_seconds` | 300 | Also how long it takes to notice that the process of an attempt died |
| `delay_seconds` | 0 | Before the first attempt |
| `priority` | 0 | Higher runs first |
| `cron`, `time_zone` | none, `UTC` | Five fields, or `@daily` and the like. Every field of the input needs a default |

An operation takes at most one input and one `stinger.jobs.Run`, both optional. The input and the result derive `std.Json`, and the
errors `std.Show`. An input that no longer fits the handler fails its job at once and names the field, so give a new field a
default while old jobs are queued.

The deriver writes:

- `Mail.Jobs.digest(input, options)`, which enqueues the job and returns its ID, and `Mail.Jobs.digest_kind()`, its settings;
- the layer `Mail.Jobs.Handlers`, which runs the jobs of the service by name.

## Enqueueing

```blood
let id = Mail.Jobs.digest(Digest { account }, .{})?
let id = Mail.Jobs.digest(Digest { account }, delay_seconds: .Some(600), singleton_key: .Some(account))?
```

While a job with a `singleton_key` waits or runs, enqueueing another of that name and key gives the ID of the first.

Enqueueing uses the `sql.Db` around it. In a transaction the job exists only if the rest commits:

```blood
sql.tx_write(|mut tx: sql.Tx| { provide { sql.InTx(tx.id()) } {
    let _ = sql"INSERT INTO accounts ...".exec()?
    let _ = Mail.Jobs.welcome(Welcome { account }, .{})?
} })?
```

The `provide` matters. `sql.Db` without `sql.InTx` is another connection, which on SQLite waits for the transaction it is called
from until it times out. The same holds for `run.log`.

## Running them

Put `stinger.jobs.schema_1()` in a migration of the app, and then:

```blood
provide {
    stinger.jobs.LocalWake, stinger.jobs.SystemZones,
    stinger.jobs.NoHandlers, Mail.Live, Mail.Jobs.Handlers, Reports.Live, Reports.Jobs.Handlers, stinger.jobs.Registered,
    stinger.http.Current.Live, ..., stinger.jobs.Admin.Sql, Api.Live, Api.Http.App, stinger.http.Stack(rules, .{}),
} {
    stinger.jobs.with_worker(.{ workers: 4 }) { stinger.http.serve(port)? }?
}
```

- `LocalWake` tells the worker at once about a job enqueued in this process. Others are found within `poll_ms`, five seconds by
  default. A process that only enqueues provides `NoWake` and no worker.
- `with_worker` must be around the server and not the other way round: it takes care that a stop signal reaches the server and does
  not end the process through a thread of the worker.
- When the server stops, the worker claims nothing more and lets running jobs finish for `drain_ms`, ten seconds by default. After
  that it gives them back without using up a retry, and cancels them. A handler that waits (`std.tasks.sleep`, a channel, the
  network) is woken by this and by its timeout. One that computes is not, and the process ends when it does.
- A handler that traps ends the process, as any trap does. Its job counts as timed out.
- `stinger.jobs.run_tick(.{})` does one pass of everything and returns what it did, for tests and for a runtime that calls it on a
  timer.
- Time is the clock of each process. Servers that share a queue need clocks that agree to within a small part of the shortest
  timeout.

Completed and cancelled jobs are deleted with their logs after `keep_days`, seven by default, and failed
ones after `keep_failed_days`, 90 by default.

Log lines and errors are stored without the secrets that `stinger.log.redact` knows. The **input and output of a job are
stored as they are**, and administrators and everyone with a copy of the database can read them: pass the ID of a secret,
not the secret.

## Schedules

A declared schedule is written to the database when a worker starts. Administrators may change or remove it, which stays so until
the declaration itself changes. Fires that were missed are made up for with one job. Zones come from the operating system: a
container needs `tzdata` for any but `UTC`, and a zone that is not there keeps the program from starting.

When the clock is set forward, a job for a skipped minute runs at the change. When it is set back, a job for a certain hour runs
once, and one for every hour (`*`) keeps running.

## The API

`stinger.jobs.Admin` has every route, for administrators only. Mount `Admin.Http.Routes` and add `stinger.jobs.admin_rules("/api/jobs")`
to the rules of the app.

| Route | |
| --- | --- |
| `GET /` | `state`, `name`, `search`, `from`, `to`, `limit`, `offset` |
| `POST /` | Enqueues a job by name after checking its input |
| `GET /stats`, `GET /kinds`, `GET /names` | Jobs by state, the jobs of this program, all names |
| `GET /{id}`, `GET /{id}/logs?after=` | One job with input and output, and its log |
| `POST /{id}/retry`, `/resume`, `/cancel`, `/rerun`, `DELETE /{id}` | 409 when the state does not allow it |
| `POST /rerun` | Up to 500 jobs |
| `DELETE /state/{state}` | Every job in a state |
| `GET /schedules`, `PUT` and `DELETE /schedules/{name}` | At most one schedule a job |

`State.actions()` and `Action.is_allowed(state)` in `lifecycle.blood` hold the rules. They need no service, so a page can use them.

## Different from Groot

- Enqueueing joins the transaction of the caller, and a schedule moves and enqueues in one transaction.
- An attempt is known by a number that only rises, not by its start time, and each job has its own timeout.
- The server logs, lists and answers as the rest of Stinger does: 409 for an action the state does not allow, 422 for bad input.
  Lists leave out input and output.
- Schedules without a zone use UTC, not the zone of the machine.
- Retrying or resuming a job whose singleton key is taken by another is refused.
- `run_tick` claims a job only when it runs it. Groot claims ten and runs one after another, so the last can time out before it
  starts.

## Why it is built this way

- Enqueueing is a function and not an operation of a service, because a service keeps the `sql.Db` it was made with and would
  write outside the caller's transaction.
- A layer is the only way to run code by name in Blood 0.0.29: callback types cannot carry needs, so a list of handlers is not
  possible. Each `Handlers` layer adds its jobs to those on its left.
- `packages/jobs_trial/run.sh` kills real processes. The tests cannot, since they are one.

## Credit

The behavior follows [Groot](https://github.com/AshikNesin/groot)'s `packages/jobs`: the states and actions, the retry policy, the API and parts of
its documentation are adapted from it. Groot is available under the MIT License, whose text is in the `LICENSE` file of this
repository, with Copyright (c) Ashik Nesin.
