# Stinger

[![Written in Blood](https://awesome-blood.com/badges/written-in-blood.svg)](https://awesome-blood.com/)

Stinger is a full-stack framework for web apps in [Blood](https://blood-lang.org). The server, the pages and the tools are all Blood, with no Node or npm. A new
app has accounts with passkeys, a typed API, pages, background jobs, files, tools for AI clients and an internal area for the people who run it. It builds into one
program, and runs on SQLite or PostgreSQL.

> [!WARNING]
> **Pre-alpha. Not for production.** Everything will change. Blood itself is pre-alpha, and its cryptography and TLS are unaudited.

## Start

You need Linux x64 or macOS arm64, [Blood 0.0.29](docs/getting-started.md#1-install) and LLVM (`brew install llvm lld` or `sudo apt install clang lld`).

```sh
git clone https://github.com/bharathvaj-ganesan/stinger && cd stinger
blood build stinger.cli.main -o bin/stinger
export PATH="$PWD/bin:$PATH"
cd .. && stinger new shop && cd shop
stinger dev
```

Open the address it prints, and make the first account.

**[Read the documentation](docs/index.md)**, or see [what is different from Groot](docs/coming-from-groot.md).

## Credits

Stinger follows two projects: [Groot](https://github.com/AshikNesin/groot) by Ashik Nesin, for what an app should start with and how it looks, and
[Moskito](https://github.com/DarthBenro008/moskito), for how a Blood backend can work. [NOTICE](NOTICE) lists what was adapted. Thank you to both.

[MIT](LICENSE)
