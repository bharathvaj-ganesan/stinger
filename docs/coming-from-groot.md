# Coming from Groot

Stinger aims to give an app the same start as [Groot](https://github.com/AshikNesin/groot), written in Blood instead of TypeScript and React. The design, many
behaviors and some of the texts come from Groot, which Ashik Nesin publishes under the MIT License. Thank you.

**Groot is ready to use and Stinger is not.** Stinger is pre-alpha, and so is its language.

## Runtime and tools

| In Groot | In Stinger |
| --- | --- |
| TypeScript, Hono, React, Drizzle, Zod | Blood for the server, the pages and the tools. No Node or npm |
| Runs on Node | One native program, for Linux x64 and macOS arm64 |
| Runs on Cloudflare Workers, with D1 and R2 | **Not supported**, and not planned |
| SQLite | SQLite or PostgreSQL |
| `pnpm dev` with hot reload | `stinger dev`. The page loads again and keeps its state when its shape is the same |
| `pnpm build`, `pnpm start` | `stinger build` makes `bin/server`, with the pages inside |
| `pnpm check`, `pnpm test` | `stinger check`, `stinger test` |
| HTTPS in development (portless) | Missing. `localhost` works without it, also for passkeys |
| `drizzle-kit` makes migrations from a schema | You write the SQL. `stinger db plan` rates its risk, and destructive changes need approval |
| Migrations run when the app starts | They run with `stinger db migrate`, and by themselves only in `stinger dev` |
| `pnpm db:studio`, `db:seed` | Missing |
| `groot:sync` and `groot:upstream` for child projects | Different: the framework is in `vendor/stinger`, which you replace. See [Project layout](project-layout.md#updating-the-framework) |
| Git hooks, secret scan, dependency and dead code checks | Missing. `stinger check` lints |
| End-to-end tests with Playwright | Missing for apps. Stinger's own tests use Chrome |

## Server

| In Groot | In Stinger |
| --- | --- |
| `defineFeature`, with one `access` | A `service` with `@stinger.http.public`, `session` or `admin` on each operation |
| A contract shared with the client | The same service. `@derive(stinger.page.Calls)` writes the client side |
| Zod schemas | Types. `@stinger.http.Input(required: true, max: 200)` for limits |
| `{ success, data, error }` around every answer | The plain value, or `application/problem+json` with a stable `code` |
| `/api/v1/…` | `/api/…` |
| Rate limits by address, trusted proxies | The same idea, and also by account. In memory only |
| Body limits, CORS, security headers, request IDs | The same. CORS allows no other origin until you list it |
| `/health`, `/ready` | The same |
| `config.ts` and environment variables | `stinger.start.Config` and `.env`. See [Deploying](deploying.md#settings) |
| Key-value store | `stinger.kv`. A time to live of zero means expired, not forever |
| App settings, for every signed-in person | For super admins only, at `/admin/configuration` |
| Logs with breadcrumbs, secrets removed | The same, as JSON |
| OpenTelemetry, Sentry, Pushover | `stinger.report`, which you connect yourself. Never tried with real accounts |
| Source maps for Sentry | Missing. Blood has no stack traces to map |

## Accounts

| In Groot | In Stinger |
| --- | --- |
| First-run setup at `/setup` | The same, and it needs a code that the server prints |
| Sign-in with a JWT | A random token, kept only as a hash in the database. People can see and end single sessions |
| PBKDF2 passwords | Argon2id. Old hashes cannot be taken over |
| Names of users | Missing. An account has an email |
| `X-Admin-Auth-Key` to make users | The same, at `/api/users` |
| Admins | Super admins, named with `stinger admin add EMAIL` |
| Passkeys | The same, in Settings › Security and on the sign-in page |
| Change the password | In Settings › Account |
| Delete an account | `POST /api/me/delete`, without a page |

## Jobs, files, AI

| In Groot | In Stinger |
| --- | --- |
| `defineJob(name, schema, handler)`, `.enqueue()` | An operation with `@stinger.jobs.job`, and a function that the compiler writes. It can join your transaction |
| Retries, delays, schedules, singleton jobs, job logs | The same. Schedules without a zone use UTC |
| Jobs dashboard at `/jobs` | At `/admin/jobs` and `/admin/schedules` |
| File storage on disk, or R2 | On disk. Another place would be one more layer, which nobody has written |
| Files page, folders, ZIP downloads | The same, at `/files`. Each account has its own files. `shared_files: true` shares them, as in Groot |
| AI client: models, streaming, tools, structured output, fallbacks, model catalog | `stinger.ai`, which you connect yourself. Never tried with real keys. Cloudflare AI Gateway and tiny-ai-gateway are there as providers |
| MCP server with OAuth and API keys | The same. Reusing an old renewal token ends the connection. Clients named by a URL need extra setup |

## In the browser

| In Groot | In Stinger |
| --- | --- |
| React components and hooks | A page is a state, messages and a function that draws. It runs on the server first, then as WebAssembly |
| React Query | `stinger.ui.Loaded` in the state of a page. There is no cache shared by pages |
| Zustand stores | The state of the page |
| Filters in the address (nuqs) | `cmds.address(…)` |
| UI kit on Base UI and Tailwind | [`stinger.ui`](components.md), plain CSS with the same look. Borders of controls are darker, for contrast |
| `QueryView`, `useConfirm`, toasts | `loaded_list`, `confirm`, `cmds.say` |
| Sidebar, account menu, command menu, hotkeys | The same, in `stinger.shell` |
| Settings with sections and a search | The same. The app's own configuration moved to `/admin` |
| Code editor (CodeMirror) for settings | Different: a text area that shows where the JSON is wrong |
| The back button closes a dialog, highlights that slide | Missing |
| Charts, date pickers | In neither |

## New here

Errors and logs are kept in the app and shown under `/admin`. Migrations say how risky they are. The server refuses to start while an address has no access
rule.
