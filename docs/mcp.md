# AI clients (MCP)

People can connect Claude, ChatGPT, Cursor, VS Code and other AI clients to your app. The client then uses the *tools* you wrote,
as the person who connected it, and sees only what that person may see. The protocol is MCP, and your app serves it at `/mcp`.

## Write tools

The example has three, in `app/todo_tools.blood`:

```blood
@derive(stinger.mcp.Tools)
pub service TodoTools {
    /// Adds a todo. The title says what needs doing.
    @stinger.mcp.tool
    fn create_todo(title: str) -> Todo fails { http.Answered }
}

pub layer TodoTools.Live: TodoTools needs { Todos } {
    fn create_todo(title: str) -> Todo fails { http.Answered } { Todos.create(Todo.Input { title: title.clone() })? }
}
```

- The model reads the comment above a tool to decide when to use it. Write it for the model.
- Call the same service as the API. Then the same limits and the same owner apply.
- `@stinger.mcp.tool(read_only, idempotent)` tells the client that a tool changes nothing, or may be repeated. `admin` tools are only for
  super admins.
- Types that a tool gives back need `std.Json` and `std.JsonSchema`.

Each such service needs two layers in `Resources`, in `app/routes.blood`: `TodoTools.Live, TodoTools.Mcp`.

[Testing](testing.md#a-tool-of-an-ai-client) shows how to test them.

## Connect a client

Set `ORIGIN` to the public address first, such as `https://app.example.com`. Then give the client this address:

```
https://app.example.com/mcp
```

It either signs in by itself, with OAuth, or sends an API key:

- **OAuth.** The client opens your app in the browser, and the person says yes on the page `/connect`.
- **API key.** A person makes one in Settings › MCP, where it is shown once. The client sends it as `Authorization: Bearer …`.

Settings › MCP also lists a person's connected clients and ends their access. Keys and tokens open nothing but `/mcp`.

## Good to know

- An access token lives an hour and is renewed by the client. When a renewal token is used twice, the connection ends, since one of
  the two may be a thief.
- Served versions of the protocol are `2026-07-28`, `2025-11-25` and `2025-06-18`. There are tools, but no resources or prompts.
- Clients that are named by a web address and not by registration need more: see `metadata_documents` in `vendor/stinger/start/README.md`.

To do without all of it, set `features: .{ mcp: false }` in `server/app.blood`, and leave its section out of the settings: see [Pages](pages.md).
