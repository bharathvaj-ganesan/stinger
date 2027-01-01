# stinger.start

Joins the packages of Stinger into one app, so that an app lists what is its own and nothing else.

```blood
fn serve(c: stinger.start.Config) -> u8 needs { stinger.start.Machine, sql.Db } fails { stinger.files.Fault, std.os.Errno } {
    provide {
        stinger.admin.Inbox.Live(2000), stinger.start.Base, stinger.start.Logs,
        stinger.files.Files.Disk(c.env.files_dir), stinger.mcp.Documents.None, stinger.page.Assets.Live(app.built_assets(), ".stinger/web"),
        app.Todos.Sql, app.TodoJobs.Live, app.TodoJobs.Jobs.Handlers, app.TodoTools.Live, app.TodoTools.Mcp,
        stinger.shell.Shell.Of(app.shell()), app.Screens.Live, app.Site.Live, app.Site.Http.App,
    } { stinger.start.serve(c, app.access_rules()) }
}
```

`examples/todos/server/app.blood` is the whole of it. `serve.blood` has the one order of everything around the app, with the
reasons. Change it there and every app follows.

- **A resource** adds its layer to the list, and its routes and rules to the app's `Site`.
- **Jobs** add two: `TodoJobs.Live` and the derived `TodoJobs.Jobs.Handlers`.
- **AI tools** add two: `TodoTools.Live` and the derived `TodoTools.Mcp`.
- **Turning a feature off** is `features: .{ mcp: false }` in the `Config`, or `files` or `passkeys`. Its routes answer 404. Leave
  its section out of `Config.sections` of the shell as well.

## What a request passes

1. Its steps are remembered, in case it ends in an error.
2. Errors of `/mcp` and OAuth get the form that AI clients read.
3. Size, other sites, who is calling, access rules. One log line for the whole, and errors as pages for browsers.
4. The limit of its route.
5. The app, or the framework's routes.

The log redacts first, then adds the steps to errors, then keeps warnings and errors for the internal area, then writes.

When a stop signal comes, `/health` says no at once. The server finishes its requests, then the worker its jobs, and then what is
left of the errors is stored.

## Addresses

| | | Types |
| --- | --- | --- |
| `/login`, `/logout`, `/setup` | everyone | `stinger.auth.Pages` |
| `/settings`, its sections, `/connect` | signed in | `stinger.settings.Settings` |
| `/files` | signed in, if the app lists it | `stinger.files_page.Screens` |
| `/admin`, its pages | super admins, if the app lists it | `stinger.admin.pages.Screens` |
| `/api/me`, `/api/me/sessions`, `/api/me/password`, `/api/me/delete` | signed in | `stinger.auth.Me` |
| `/api/users` | the admin key | `stinger.auth.Users` |
| `/api/passkeys`, `/api/passkeys/ceremony/*` | signed in; signing in is for everyone | `stinger.passkeys.Passkeys`, `Ceremonies` |
| `/api/files`, `/api/folders` | signed in | `stinger.files.Api` |
| `/api/mcp/keys`, `/connections`, `/requests/{id}` | signed in | `stinger.mcp.Connections` |
| `/mcp`, `/oauth/*`, `/.well-known/*` | AI clients | `stinger.mcp.Protocol` |
| `/admin/api/overview`, `/system`, `/errors`, `/logs` | super admins | `stinger.admin.Admin` |
| `/admin/api/jobs` | super admins | `stinger.jobs.Admin` |
| `/admin/api/settings` | super admins | `stinger.kv.Settings` |
| `/health`, `/ready`, `/assets/*` | everyone | |

An app cannot declare one of these itself: the server then does not start.

## Settings

`Env.load()` reads the environment and `.env`.

| | |
| --- | --- |
| `DATABASE_URL` | Required |
| `PORT`, `HOST` | `8080` and `127.0.0.1`. `HOST=0.0.0.0` accepts other machines |
| `ORIGIN` | The public address, such as `https://app.example.com`. `http://localhost:PORT` without it. Passkeys and AI clients belong to it |
| `TRUSTED_PROXIES` | Addresses or ranges of proxies, with commas. Only they may say who a client is, which the limits count by. One on this machine by default |
| `ADMIN_AUTH_KEY` | At least 32 characters. Opens `/api/users` to programs that send it as `X-Admin-Auth-Key` |
| `FILES_DIR` | `files` |
| `LINGER_MS` | How long to go on answering after a stop signal. 0 |

## Limits

For each address: 30 sign-ins and password checks, 10 uses of the admin key and 60 OAuth requests in 15 minutes. For each account:
50 uploads in 15 minutes. Attempts on one account have to
wait longer and longer, as `stinger.auth` describes. `limits` in the `Config` replaces all but that for OAuth. Counts are in memory, for each process.

## Accounts

- `server admin add EMAIL`, `admin remove EMAIL` and `admin list` say who is a super admin. In a project, `stinger admin` does the
  same. The last one cannot be removed, nor can their account be deleted.
- Deleting an account deletes its sessions, passkeys, keys and connected apps in the same transaction. Tables of an app refer to
  `accounts (id)` with `ON DELETE CASCADE`.

## Tables and cleanup

An app's migrations begin with `stinger.start.migrations()`, versions 1 to 7. Its own start at 8. Names of accounts came later, so an app adds
`.{ version: N, name: "account_names", up: stinger.auth.schema_3() }` with its next version. A new project has it. The job `stinger.cleanup` deletes
what has expired in every package, once an hour.

## Not joined

`stinger.ai` and `stinger.report` are in `vendor/stinger` of a project, and an app that needs them names them in its manifest and
provides their layers as their READMEs say. `Documents.None` means that AI clients register themselves:
for those that are named by a URL, provide `stinger.mcp.Documents.Web` with a real TLS, and set `metadata_documents`.
