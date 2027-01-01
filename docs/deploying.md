# Deploying

`stinger build` makes `bin/server`, one file with everything in it. It needs no Blood, LLVM, Node or other file on the server. Build it on the kind of machine
it will run on: Linux for Linux.

The program speaks plain HTTP on `127.0.0.1:8080`. A proxy in front of it does HTTPS.

## On a Linux server

Make a user that runs it, and a folder. Then copy `bin/server` to `/srv/shop/server`:

```sh
sudo useradd --system --home /srv/shop shop
sudo mkdir -p /srv/shop
```

Write `/srv/shop/.env`:

```sh
DATABASE_URL=/srv/shop/app.db
ORIGIN=https://app.example.com
FILES_DIR=/srv/shop/files
LINGER_MS=5000
```

Give all of it to that user, so that nobody else can read the settings, and make the tables. The program does not do that by itself:

```sh
sudo chown -R shop /srv/shop && sudo chmod 700 /srv/shop && sudo chmod 600 /srv/shop/.env
sudo -u shop sh -c 'cd /srv/shop && ./server db migrate'
```

Let systemd run it, in `/etc/systemd/system/shop.service`:

```ini
[Unit]
Description=Shop
After=network-online.target
Wants=network-online.target

[Service]
User=shop
WorkingDirectory=/srv/shop
ExecStart=/srv/shop/server
Restart=on-failure
TimeoutStopSec=60

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now shop
sudo journalctl -u shop -f
```

The address for the first account is in that output, with `ORIGIN` in front. Open it once the proxy runs.

## The proxy

[Caddy](https://caddyserver.com) gets certificates by itself. This is the whole `Caddyfile`:

```
app.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

With nginx, pass these on:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 100m;
}
```

The `Host` header matters: without it, the app takes its own pages for another site and refuses their changes.

**A proxy on another machine** has to be named in `TRUSTED_PROXIES`, with `HOST=0.0.0.0` for the app. Otherwise all your users look like one
client, and share its limits. Close the app's port to everyone but the proxy.

## Settings

| | Default | |
| --- | --- | --- |
| `DATABASE_URL` | required | A file for SQLite, or `postgres://…` |
| `ORIGIN` | `http://localhost:PORT` | The public address. Passkeys and AI clients depend on it |
| `HOST`, `PORT` | `127.0.0.1`, `8080` | `HOST=0.0.0.0` accepts other machines |
| `TRUSTED_PROXIES` | this machine | Addresses or ranges of proxies, with commas |
| `ADMIN_AUTH_KEY` | none | At least 32 characters. Opens `/api/users` to programs |
| `FILES_DIR` | `files` | Where uploads go |
| `LINGER_MS` | 0 | How long to go on answering after a stop signal |

`GET /health` answers 200 while the server takes requests, and `GET /ready` while the database answers too. Use them for a load balancer or a monitor.

## Backups

Back up the database, the files folder and `.env`. Run these as root, and make the folder `/backup` first.

SQLite can be copied while the app runs, but only with its own tool. Copying the file with `cp` can give you a broken copy:

```sh
sqlite3 /srv/shop/app.db ".backup '/backup/shop-$(date +%F).db'"
rsync -a /srv/shop/files/ /backup/files/
```

For PostgreSQL:

```sh
pg_dump --format=custom --file=/backup/shop.dump "postgres://…"      # the DATABASE_URL
```

To restore, stop the app, put the files back, and for SQLite also delete `app.db-wal` and `app.db-shm` beside the old database. Try it once before you
need it.

## Updates

Back up first. Copy the new program to `/srv/shop/server.new`, then:

```sh
sudo chown shop /srv/shop/server.new
sudo -u shop sh -c 'cd /srv/shop && ./server.new db plan'      # what it would change
sudo systemctl stop shop
sudo -u shop sh -c 'cd /srv/shop && mv server.new server && ./server db migrate'
sudo systemctl start shop
```

The app is away for a few seconds. To go back, put the old program and, if there were migrations, the old database back: migrations only go forward.

On a stop signal the server finishes open requests for up to 10 seconds, and then its jobs for up to 10 more.

## Several servers

Use PostgreSQL. Servers that share a database share sign-ins and jobs. They do not share the files folder, unless it is on a shared disk, nor their counts of
requests.

There is no hosting on Cloudflare Workers or other serverless platforms.
