# The internal area and settings

`/admin` is for the people who run the app, called super admins. It is about the program: its errors, logs, jobs and health. It is not a place
to edit your customers' records, so build pages of your own for that.

| Page | |
| --- | --- |
| Overview | What needs attention now: open errors, failed jobs, health |
| Jobs, Schedules | See [Jobs](jobs.md). Retry, cancel, run again, start one, change when it runs |
| Errors | Grouped by cause, with the steps before each. Mark one as solved, and it comes back when it happens again |
| Logs | Recent warnings and errors |
| System | Version, start, memory (on Linux), database and migrations |
| Configuration | Settings of the app, below |

Programs find the same under `/admin/api`. `vendor/stinger/start/README.md` lists the addresses.

Nobody else sees that it exists. `stinger admin add EMAIL` lets somebody in. An app without the line `pages.push(stinger.admin.pages.entry())` in
`app/routes.blood` has no such pages.

## Settings that change while the app runs

Super admins can store settings by name. Your code reads them:

```blood
let open = stinger.kv.setting<bool>("signup.open")? ?? false
```

They are set in `/admin/configuration`, as JSON: here `true` or `false`. All super admins can see every value, so keep secrets in the
environment.

## Keeping small things

The same store is there for your own code, for values that do not need a table:

```blood
let codes = stinger.kv.Space.new("login-code")
codes.set(email, code, .Some(std.time.seconds(600)))?     // gone after ten minutes
codes.take<str>(email)?                                   // the value, for one caller only
```

`vendor/stinger/kv/README.md` has the rest, such as counting safely and doing something once a day. Add `stinger.kv` to the `deps` in the manifest of the
package that uses it.

## Settings of the program

They come from the environment, or from `.env` in the folder where the program starts. [Deploying](deploying.md#settings) lists them. What is the same on every
computer is in `server/app.blood`, in `stinger.start.Config`:

```blood
stinger.start.Config {
    name: app.NAME.clone(), env: env.clone(), migrations: migrations(), version: "1.4.0",
    features: .{ mcp: false },
}
```

## How often somebody may call

The framework limits signing in, the admin key, uploads and AI clients that connect. Add limits of your own to those:

```blood
fn with_reports() -> Vec<stinger.limits.Limit> {
    let all = stinger.start.usual_limits()
    all.push(.{ name: "reports", routes: ["POST /api/reports"], max: 5, window_s: 3600, by: .Caller })
    all
}
```

and give them to the `Config` as `limits: with_reports()`. `by: .Caller` counts for each account, and otherwise each address. Too many requests get 429 and
a `Retry-After`. Counts are in memory, so each running server has its own.
