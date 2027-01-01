# Background jobs and schedules

A job is work that nobody waits for: sending something, cleaning up, asking a slow service. Jobs are kept in the app's database, so they
survive a restart, and they run in the same program as the server.

## Write one

The operations of a service are the jobs, and its layer does the work:

```blood
@derive(std.Json)
pub struct Welcome { pub account: str }

@derive(stinger.jobs.Jobs)
pub service Mail {
    @stinger.jobs.job(retries: 5, retry_delay_seconds: 30)
    fn welcome(input: Welcome, run: stinger.jobs.Run) fails { sql.Error }

    @stinger.jobs.job(cron: "0 3 * * *", time_zone: "Asia/Kolkata")
    fn nightly()
}

pub layer Mail.Live: Mail needs { sql.Db, std.sys.Clock, std.Log } {
    fn welcome(input: Welcome, run: stinger.jobs.Run) fails { sql.Error } {
        run.log(.Info, "Welcoming", [.Str("account", input.account)])
    }
    fn nightly() {}
}
```

Your project has one in `app/todo_jobs.blood`. Add two layers for each such service to `Resources` in `app/routes.blood`: the work, and the
part that finds it by name.

```blood
Mail.Live, Mail.Jobs.Handlers,
```

**A job may run twice.** A server can die after the work is done and before that is written down. So write jobs that do no harm
when repeated: check what is already done, or use `INSERT … ON CONFLICT`.

## Start one

```blood
let _ = Mail.Jobs.welcome(Welcome { account: account.clone() }, .{})?
let _ = Mail.Jobs.welcome(Welcome { account: account.clone() }, delay_seconds: .Some(600), singleton_key: .Some(account.clone()))?
```

The function that does this has to say `needs { sql.Db, std.sys.Clock, std.sys.Random, stinger.jobs.Wake }`. With a `singleton_key`, a second job
of the same name and key is not added while the first one waits or runs.

Started inside a database transaction, the job only exists if the transaction succeeds. `vendor/stinger/jobs/README.md` shows how.

## What you can set

| | Default | |
| --- | --- | --- |
| `retries` | 3 | How often to try again after a failure |
| `retry_delay_seconds` | 60 | Doubles each time, up to a day |
| `timeout_seconds` | 300 | Then the attempt counts as failed |
| `priority` | 0 | Higher goes first |
| `cron`, `time_zone` | none, `UTC` | When to run by itself |
| `name` | that of the operation | What is stored. Change the operation freely if you set it |

Give a new field of an input a default, because older jobs may still be waiting.

Finished jobs are deleted after a week, and failed ones after 90 days. What a job takes and gives back is stored as it is, where super
admins can read it: pass the ID of a secret, not the secret.

[Testing](testing.md#a-job-and-its-log) shows how to test a job.

## Look at them

Super admins see all jobs at `/admin/jobs`, with what went in, what came out and the log of each. They can retry, cancel and start jobs, and change
schedules. Failed jobs also show on the front page of [the internal area](admin-and-settings.md).

The framework has one job of its own. `stinger.cleanup` deletes what has expired, every hour.
