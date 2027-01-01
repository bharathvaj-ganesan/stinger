# stinger.workers

Runs a Stinger app on Cloudflare Workers. The app is compiled to WebAssembly and runs in one Durable Object, which has a SQLite
database of its own. `host.mjs` connects the two and has no dependencies. `blood show --docs NAME` has the details of each name,
and `packages/workers_trial` is a complete example: the notes app with its server, unchanged, and a Worker beside it.

Only an app for Workers needs this package, and only its development needs Node, for `wrangler`. Building needs clang and `wasm-ld`;
set `BLOOD_CC` and `BLOOD_WASM_LD` if Blood does not find them.

## A Worker beside an app

```
package.blood      Package { name: "project", entry: "app.main" }
app/               the app and its server
worker/            package.blood and worker.blood
index.mjs  wrangler.jsonc
```

The first file is needed because `app.main` provides the whole machine, and Blood lets another package use `app` only when that is
the program of the project. `worker/package.blood` depends on `stinger.workers` with `allow_ffi: true` and has this section:

```blood
ffi: Ffi { symbols: ["stinger_*"], common: Link { ld_flags: ["--allow-undefined"] } }
```

`worker.blood` exports three functions, which provide everything anew for each call:

```blood
@export("stinger_start")
pub fn start() {
    provide { stinger.workers.Cloudflare, stinger.workers.Console(.Info), stinger.workers.ObjectDb } { stinger.workers.start(app.migrations()) }
}

@export("stinger_fetch")
pub fn fetch(wire: [u8]) {
    provide { stinger.workers.Cloudflare, stinger.workers.Console(.Warn), stinger.workers.ObjectDb } {
        try {
            provide { stinger.workers.JobWake, ..., Api.Live, Api.Http.App, stinger.http.Stack(rules(), .{}) } { stinger.workers.answer(wire) }
        } catch { stinger.http.BadRoutes { reason } => stinger.workers.refuse(reason) }
    }
}

/// Only for an app with jobs.
@export("stinger_tick")
pub fn tick() { provide { ..., std.tasks.PoolTasks, stinger.workers.UtcZones, Mail.Jobs.Handlers, stinger.jobs.Registered } { stinger.workers.tick() } }
```

`index.mjs` is the program of the Worker. `wrangler.jsonc` binds `APP` to the class `App`, which has to be in `new_sqlite_classes`.

```js
import { appObject, appWorker } from "./vendor/stinger/workers/host.mjs";
import app from "./build/app.wasm";
export const App = appObject(app);
export default appWorker();
```

```sh
blood build worker --emit cdylib --target wasm32-unknown-unknown --release -o build/app.wasm
```

## The layers

| Instead of | | |
| --- | --- | --- |
| `std.sys.Host` | `Cloudflare` | Clock, randomness, and variables and secrets as `std.sys.Env` |
| `log.Stderr` | `Console(.Info)` | JSON lines |
| `sql.sqlite.Open` | `ObjectDb` | |
| `http.ClientFetch` | `Fetch(false)` | One hop at a time, bodies as they arrive. `true` permits `http://` |
| `crypto.awslc` | `WebCrypto` | HMAC, PBKDF2, and the verification of ES256, EdDSA, RS256 and PS256. Everything else is `Unsupported` |
| `stinger.jobs.LocalWake` | `JobWake` | |
| `stinger.jobs.SystemZones` | `UtcZones` | Workers have no time zone files, so schedules are in UTC |
| | `R2("BUCKET")`, `RateLimits` | `Bucket` and `Limiter`. `JOINING.md` connects them to `stinger.files` and `stinger.limits` |

Nothing in memory lasts from one request to the next, and there are several instances of the app at once. What counts or caches in
memory on a server, such as `stinger.limits.Store.Memory`, does not work here.

## The database

- Integers are exact over the whole range of `i64`, and reals stay reals. Cloudflare hands over JavaScript numbers, so integers
  cross as text and the SQL is changed for it (`rewrite.blood`).
- Transactions and savepoints are real. **While one is open, Cloudflare lets no other request into the object**, so a transaction must not
  wait for the network.
- `RETURNING *` is refused: list the columns. A query may return 32 MiB, and have 100 parameters and 100 KB of SQL.
- Everything runs in one object in one place, one statement at a time. That is right for an app with hundreds of requests a second and not
  for one with thousands.

## Migrations

No command can reach the database of a Durable Object, so the object brings it up to date itself, before its first request after a
deployment, and all of it or nothing:

1. **Safe migrations are applied.** These are those that `stinger.db` calls safe.
2. **All others wait for approval of exactly that plan.** The object answers 503 with the code `migration_approval_required` to every request and
   writes the plan and its hash to the log. Set the variable `MIGRATION_APPROVAL` to the hash and deploy again. It counts for no other plan, so it
   may stay.
3. **An edited or misplaced migration is refused** with `migration_history`.
4. **An object without any tables gets everything.** It has nothing to lose.

To avoid the 503, try the deployment in a preview environment with a copy of the schema: the hash is the same wherever the same
migrations were applied before. The release before keeps working with a newer schema, so you can go back.

## Jobs

They run after the request that enqueued them has its answer, and when the cron trigger fires: set one to `* * * * *`. Each attempt is a
call of its own, so each has the whole time limit, and one that traps takes no other with it. A handler that runs too long is not
interrupted, as on a server, but another attempt starts once its time is up. Wait with `std.sys.Clock.sleep`. `std.tasks.sleep` returns at once here.

## Limits

`appObject(app, options)` takes them:

| | Default | Beyond it |
| --- | --- | --- |
| `maxBody` | 4 MiB, and `Stack` has its own for each route | 413 |
| `maxHeaders` | 64 KiB | 431 |
| `maxResponse` | 16 MiB | 500, and a line in the log |
| `instances` | 4 requests at once. Each has memory of its own, and an object has 128 MB | The next ones wait |
| `maxWaiting`, `waitMs` | 100 requests, 10 seconds | 503 |

When the app traps, the client gets a 500 that says nothing more, the transaction is undone, the log says where, and the next request gets
a new instance. A response with a body that the server would send piece by piece (`SizedEmpty`) is a 500 so far.

## Passwords

`stinger.auth` works here on the **paid plan**: `WebCrypto` runs Argon2id in WebAssembly. With 19 MiB and two passes it takes about 20 ms on an
Apple M-series Mac, and a request to a Durable Object may compute for 30 seconds. The code is that of Blood's standard library, which
its authors call unaudited. The trial compares it with the implementation in Node.

On the **free plan**, 10 ms are too little. `hash_password` and `check_password` use PBKDF2-SHA256 there, with 100,000 rounds, the most that Workers allow, and
the algorithm and count in the hash. That is a sixth of what OWASP recommends: weaker, so prefer the paid plan or passkeys.
