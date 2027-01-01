# Key-value store, settings, limits, health and log

Notes for the packages `stinger.kv`, `stinger.limits`, `stinger.health` and `stinger.log`. Much of their behavior follows
[Groot](https://github.com/AshikNesin/groot), MIT, Ashik Nesin. `blood show --docs NAME` has the details of each name.

## stinger.kv

JSON values in the app's database. Put `stinger.kv.schema_1()` in a migration of the app and provide `stinger.kv.Kv.Sql`.

```blood
let codes = stinger.kv.Space.new("login-code")          // keys are stored as login-code:<key>
codes.set(email, code, .Some(std.time.seconds(600)))?
codes.get<str>(email)?                                  // None when missing or expired
codes.take<str>(email)?                                 // the value, for one caller only
codes.add(email, code)?                                 // false when the key is taken
counts.update<u64>("visits", { n => (n ?? 0) + 1 })?    // runs again when another write came in between
tasks.claim("digest", std.time.seconds(86_400))?        // true for one caller a day
codes.list<str>(prefix: "ada", limit: 20)?              // a page, by the bytes of the keys
codes.clear("ada")?
stinger.kv.Kv.purge()?                                  // deletes what expired: run it now and then
```

- Without a time to live an entry stays. A time to live of zero means expired, unlike in Groot, where it means forever.
- A prefix is found by reading all keys, because one schema for both databases cannot have an index for it. Use a table of its own
  for anything large.
- Expiry uses the clock of the process. Servers that share a database need clocks that agree.
- `update` gives up with `Busy` after 1000 lost tries.

`Settings` has routes to list, read, write and delete app settings, for administrators only. An app reads one with
`stinger.kv.setting<bool>("signup.open")?`. Administrators see every value, so no secrets belong there.

## stinger.limits

```blood
let limits: Vec<stinger.limits.Limit> = [
    .{ name: "login", routes: ["POST /login", "/passkeys/*"], max: 10, window_s: 60 },
    .{ name: "files", routes: ["/files/*"], max: 100, window_s: 60, by: .Caller },
]
provide {
    stinger.limits.Peer.Socket, stinger.limits.Client.Behind(proxies), stinger.limits.Store.Memory(100_000),
    Api.Http.App, stinger.limits.Limited(limits), stinger.http.Stack(rules, .{}),
} { ... }
```

- A limit is a token bucket: all of it may be used at once, and it comes back evenly. In the worst case twice the limit passes in
  one window, as with Groot's fixed windows.
- A limit for a route that does not exist keeps the server from starting.
- `Limited` stands inside `Stack`, so requests that are refused for want of a session are not counted.
- **The peer.** `Peer.Socket` knows who is connected if the app runs with `stinger.http.serve_with_peers`, which needs
  `provide { stinger.peer.Sys, stinger.peer.Live }` in `main` and `allow_ffi: true` on the `Dep` of `stinger.peer`. Blood 0.0.29 does not tell
  an app itself. Under plain `serve`, or with `Peer.Unknown`, all clients share one count and one of them can lock out the others, so
  `serve` warns when it listens beyond the loopback address. `Peer.Fixed("127.0.0.1")` is for a server on the loopback address behind a proxy
  that is in `Proxies`.
- Hops in `X-Forwarded-For` that are not plain addresses, such as `1.2.3.4:5678`, are not believed, and the proxy counts
  as the client. Groot takes them as they are, which gives a client a new count for every port.
- `Store` is a service. One that only says yes or no, as Cloudflare's does, leaves the other fields out, and the headers with them.

## stinger.health

`/health` and `/ready` answer 200, or 503 with the code `shutting_down` or `not_ready`. The cause is only in the log.

`Shutdown.OnSignal` starts the shutdown when SIGINT or SIGTERM arrives. `ServeOptions.linger_ms` says how long the server goes on
answering after that, with `/health` at 503, before it closes its port and lets open requests finish. It is 0 by default, which
suits development: probes then find the port closed. In production use a few seconds, more than the time between two probes. A
second signal ends the process at once, with status 130 and without running any `defer`.

## stinger.log

```blood
provide {
    std.Log.Null, log.Stderr(.{ format: .Json }), log.Ring(errors),
    stinger.log.Trail.Live, stinger.log.WithSteps, stinger.log.Redact,      // in this order, after the layers that write
} { ... Stack(rules, .{}), stinger.log.Traced ... }                         // Traced around Stack
```

- `Redact` replaces the values of fields with a secret's name, and credentials it knows by their shape in any text. It cannot know
  other secrets. That includes one in the path of a request: put those in a body or header.
- `Trail.add("mail", "sent", [...])` remembers a step of the request. An error that the request logs has the last 50 of them. Steps of
  tasks that a handler forks are dropped.
- To keep errors, give `log.Ring` a buffer with the lowest level `.Error`, drain it from a place that may use the database, and turn
  each record into an `ErrorRecord`.

## Tests

The PostgreSQL tests use `STINGER_TEST_DATABASE_URL` like those of the rest of the repository.
