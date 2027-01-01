# stinger.settings

The sections of the settings that every app has, and the page where somebody lets an AI client in. `stinger.start` mounts
them. The frame around them, the list of sections and the search are in `stinger.shell`, whose README says how an app adds
a section of its own.

| Address | |
| --- | --- |
| `/settings` | Goes on to the first section |
| `/settings/account` | Who is signed in, the password, the sessions |
| `/settings/appearance` | The theme, kept in a cookie, so that the first paint is right |
| `/settings/security` | Passkeys: add, rename, delete |
| `/settings/mcp` | The address of the MCP server, API keys, connected apps |
| `/connect` | The consent page, where `/oauth/authorize` sends the browser |

An app puts them into its lists, and leaves out or moves what it wants:

```blood
pages.append_cloned(stinger.settings.Settings.pages(""))
.{ brand: "Shop", pages, sections: stinger.settings.Settings.sections("") }
```

The pages call the APIs at the addresses where `stinger.start` has them: `/api/me`, `/api/passkeys` and `/api/mcp`.

Settings of the app itself are not here: they belong to `/admin`.

The layout and some of the words follow [Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, which is MIT licensed.
