# Getting started

You will install the tools, make an app, sign in, change something and build a program for a server. It takes about ten
minutes, most of it waiting for the first build.

> Stinger is pre-alpha. Use it to try things out, not for real users. See [Security](security.md).

## 1. Install

You need Linux on x64 or a Mac with Apple silicon.

Pages run in the browser as WebAssembly, so you need an LLVM that can make it:

```sh
brew install llvm lld              # macOS. Both: lld is not in llvm
sudo apt install clang lld         # Debian, Ubuntu
```

Get Stinger, and the version of the Blood compiler it is made for. The script checks the download against a known hash:

```sh
git clone https://github.com/bharathvaj-ganesan/stinger
cd stinger
scripts/install-blood.sh ~/blood-0.0.29
export PATH="$HOME/blood-0.0.29:$PWD/bin:$PATH"

blood build stinger.cli.main -o bin/stinger
stinger help
```

Put the `export` line, with the full path of your checkout in place of `$PWD`, into your shell's profile to keep it.

## 2. Make an app

```sh
cd ..
stinger new shop
cd shop
stinger dev
```

`stinger new shop --db postgres` makes one for PostgreSQL. Then set `DATABASE_URL` in `.env` to an empty database first.

`stinger dev` builds the app, brings the database up to date and serves it at <http://localhost:8080>. Stop it with Ctrl+C. If
that port is taken, write another into `.env`, such as `PORT=4200`.

## 3. Make the first account

The first start prints an address like this in the terminal:

```
No account exists yet. Make the first one here: http://localhost:8080/setup?code=…
```

Open it, and choose an email and a password. The code keeps strangers from claiming a new server before you do. This first
account is a *super admin*: it may use the internal area under `/admin` too.

You are now in the example app, a todo list. Add one. Look around too: files, your settings behind your name at the bottom left, the internal
area, and the command menu with ⌘K or Ctrl+K.

## 4. Change something

Leave `stinger dev` running and open `app/todos_page.blood`. Find this line in `draw`:

```blood
let title = stinger.page.limits(Todo.Input.fields().title).set("value", s.draft).set("placeholder", "What needs doing?").set("autocomplete", "off")
```

Change the placeholder to `"What should we sell?"` and save. The browser loads the page again by itself, and keeps what you
had typed.

Now make a mistake, such as removing a quote, and save. The error shows over the page and in the terminal, and the last good
version goes on working. Put the quote back.

The name of the app is in `app/name.blood`.

## 5. Check and test

```sh
stinger check     # types, ownership and lint
stinger test      # the tests of the app
```

`stinger check` also prints advice about files in `vendor/`. Those are the framework's, so you can ignore it. What counts is `ok: check`.

## 6. Build and run it

```sh
stinger build
```

This makes `bin/server`: one file with the app, its pages, styles and scripts inside. Run it like this:

```sh
bin/server db migrate
bin/server
```

To put it on a server, read [Deploying](deploying.md).

## Reading Blood

You can follow the example without knowing Blood. A few things look unusual at first:

| You see | It means |
| --- | --- |
| `fails { http.Answered }` | The function can fail in this way. `?` after a call passes the failure on |
| `needs { sql.Db }` | The function uses the database. Nothing can use the database, clock or network without saying so |
| `service` and `layer` | An interface, and one way to do it |
| `provide { A, B } { … }` | Inside the braces, `A` and `B` are what does the work |
| `mut s`, `move x` | The function changes `s`, or takes `x` away from the caller |
| `.Some(x)`, `.None` | A value that may be missing. There is no `null` |
| `sql"… $id"`, `html"… $name"` | The value is sent apart from the SQL, or escaped for HTML |
| `name: value` at the end of a call | Options. Those you leave out have defaults |

`blood guide` explains the language, and `blood show --docs stinger.ui.button` any name in Blood or Stinger.

Next: [how a project is laid out](project-layout.md).
