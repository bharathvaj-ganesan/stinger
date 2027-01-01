# stinger.mcp

AI clients such as Claude, ChatGPT, Cursor and VS Code use the tools of an app at `/mcp`, as the person who let them in.
A client signs in through the OAuth 2.1 server in this package, or sends an API key. The protocol is Blood's `mcp.http`.

## Tools

A service whose operations are tools derives `stinger.mcp.Tools`. The name of a tool is the name of its operation, and
its schemas come from the types, which need `std.Json` and `std.JsonSchema`.

```blood
@derive(stinger.mcp.Tools)
service NoteTools {
    /// Lists the newest notes.
    @stinger.mcp.tool(read_only, idempotent)
    fn list_notes(limit: Option<u64>) -> Vec<Note> fails { http.Answered }

    @stinger.mcp.tool(description: "Deletes a note.", idempotent, admin)
    fn delete_note(id: str) fails { http.Answered }
}
```

- The model reads the description: the doc comment, or `description`.
- `read_only` and `idempotent` are hints for the client. `admin` tools exist only for administrators.
- A tool asks `stinger.http.Current.caller()` who is calling, as a handler does, and may call the same services.
- It fails with `stinger.http.problem`, `invalid` or `db`. The model reads the detail and the fields, never the cause.
- An argument that is missing, of the wrong type or unknown is refused before the tool runs.
- A result that is not an object arrives as `{"result": ...}`, because clients of the 2025 protocol take only objects.

## Connecting it

```blood
@http.mount(path: "/")
fn mcp(mut r: http.At<stinger.mcp.Protocol.Http.Routes>) -> http.Response
@http.mount(path: "/api/mcp")
fn mcp_account(mut r: http.At<stinger.mcp.Connections.Http.Routes>) -> http.Response
```

The access rules are `stinger.mcp.rules()` and `stinger.mcp.account_rules("/api/mcp")`, and the tables are
`stinger.mcp.schema_1()` for a migration of the app.

```blood
let settings = stinger.mcp.Settings { origin: "https://app.example.com", name: "Example" }
provide {
    AppAccounts, AppAuth, stinger.mcp.Auth(settings),
    http.DnsLookup, tls.awslc.Sys, tls.awslc.Live, stinger.mcp.Documents.Web, AppLimits,
    stinger.mcp.Toolbox.Empty, NoteTools.Live, NoteTools.Mcp,
    stinger.mcp.Protocol.Live(settings), stinger.mcp.Connections.Live(settings),
    Api.Live, Api.Http.App, stinger.http.Stack(rules, .{}), stinger.mcp.Front(settings),
} { stinger.http.serve(8080)? }
```

| The app provides | What for |
| --- | --- |
| `Accounts` | Finds the account behind a token, on every request. An account that is gone has no access |
| `Limits` | Slows down the OAuth endpoints, which are open to everyone. `Limits.None` does not |
| `Documents` | Fetches the metadata document of a client. `Documents.Web` uses Blood's HTTP client and needs a real `tls.Tls`. `Documents.None` with `metadata_documents: false` goes without |
| `stinger.mcp.forget(account)` | Call it when an account is deleted |
| A page at `/connect` | See below |

`stinger.mcp.Auth` goes after the `Auth` of the app and `stinger.mcp.Front` after the `Stack`. Without the first, the
endpoint answers 500. Without the second, errors leave as problems, which MCP clients do not read, and browser-based
clients are refused by CORS.

The server does not open when the origin is no URL or two tools have the same name.

`tls` is a direct dependency, so `workspace.blood` must not hold a `Grant` with `via: ["http", "tls"]`.

## The consent page

`/oauth/authorize` sends the browser to `/connect?request=ID`. The page reads `GET /api/mcp/requests/ID`, and sends the
answer as `{"approve": true}` with `POST` to the same address. It then goes to the `redirect_to` it gets back. It must:

- ask the person to sign in first, and come back to the same address;
- say that the name is unverified when `publisher` is null, and name the publisher otherwise;
- show `return_host`, and warn that any program on this computer may be asking when `loopback` is true.

`/connect?error=CODE&error_description=TEXT` shows what is wrong with a request. It does not go to the client,
which anybody can register with any address: the browser leaves the app only after a signed-in person has answered. The text is from the URL, so
anybody can choose it: show it as plain text.

## What it does and refuses

- The endpoint takes `2026-07-28`, and `2025-11-25` and `2025-06-18` without a session. `GET` and `DELETE` answer 405.
- An `Origin` must be the app's own or in `allowed_origins`.
- PKCE with `S256` is required. A redirect URI matches exactly, apart from the port of a loopback address.
- A code lives 5 minutes and works once. A wrong verifier uses it up. When it comes back, its grant ends.
- An access token lives an hour. A refresh token lives 30 days and works once. When an old one comes back, or two
  refreshes run at the same time, the grant ends: nobody can tell the client from a thief. A client that refreshes in
  parallel has to ask the person again.
- Tokens are bound to `<origin>/mcp`, and open nothing else. API keys too.
- A registered client that holds no grant goes after 30 days, and later than any open request or code of its own. It is
  then looked at once a day. A process cleans up at most once a minute, and at most 100 clients at a time.
- Registration answers 503 while `max_unused_clients` (10,000) registered clients were never connected. Somebody can
  fill that up on purpose, which is what `Limits` is for. Clients with a metadata document are not affected.
- Only SHA-256 hashes of secrets are stored. Each secret holds 32 random bytes.
- A metadata document is fetched over HTTPS, without redirects, from public addresses as they are after resolving the
  name, and with at most 64 KB and 5 seconds.
- At most two requests at a time fetch a document, and the others get an error at once, so that a slow address holds up
  nobody else. A document is kept for 5 minutes, and an address that failed is asked again after 30 seconds. Looking up
  its name has no time limit in the operating system, which is why the number is what is limited.
- Changes by a signed-in person need `Sec-Fetch-Site: same-origin` or the app's own `Origin` when a cookie is sent.

It follows the MCP support of Groot, and differs on purpose:

- Groot does not notice a reused refresh token or code. Here its grant ends.
- Groot checks the host of a document by its name only, as Workers have no DNS. Here the resolved address counts.
- `loopback` is about the address that this request returns to. Groot looks at whether all registered ones are loopback.
- For a private scheme such as `cursor://`, `return_host` is the scheme. Its host could be made up.
- `2025-03-26` and older are not served: Blood's `mcp` does not speak them. A client that opens with an older version is
  offered `2025-11-25`.
- No resources, prompts or `subscriptions/listen`, and no JSON body at the token endpoint.

## Tests

```sh
blood test packages/mcp --skip-tag postgres
STINGER_TEST_DATABASE_URL=postgres://... blood test packages/mcp
```

## Credits

The behavior, the texts of some errors and the consent model are adapted from
[Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, under the MIT License:

> Copyright (c) Ashik Nesin
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
