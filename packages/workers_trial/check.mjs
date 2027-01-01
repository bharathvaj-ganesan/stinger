// Starts the trial in a local workerd and uses it. Nothing is deployed, and no account is needed.
// run.sh builds the app first.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { connect } from "node:net";
import { rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const port = Number(process.env.PORT ?? 18080);
const base = `http://127.0.0.1:${port}`;
const here = fileURLToPath(new URL(".", import.meta.url));
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const admin = { Authorization: "Bearer trial" };

let server;
let log = "";
function stop() {
  if (!server) return;
  // Wrangler starts workerd, so the whole group has to go.
  try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone already */ }
  server = undefined;
}
async function start(vars = {}) {
  stop();
  log = "";
  const args = ["dev", "--local", "--port", String(port), "--inspector-port", "0", "--test-scheduled", "--persist-to", "build/state", "--show-interactive-dev-session=false"];
  for (const [name, value] of Object.entries({ API_TOKEN: "trial", ...vars })) args.push("--var", `${name}:${value}`);
  server = spawn(`${here}node_modules/.bin/wrangler`, args, { cwd: here, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });
  for (const out of [server.stdout, server.stderr]) out.on("data", (d) => { log = (log + d).slice(-200_000); });
  for (let n = 0; n < 300; n++) {
    if (server.exitCode !== null) throw new Error("wrangler ended");
    if (log.includes("Ready on")) return;
    await pause(100);
  }
  throw new Error("wrangler did not start");
}
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(1));
setTimeout(() => { console.error(`${log.slice(-4000)}\ntrial: took too long`); process.exit(1); }, 240_000).unref();

async function ask(method, path, { headers = {}, body } = {}) {
  const res = await fetch(base + path, { method, headers, body, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { /* text it is */ }
  return { status: res.status, headers: res.headers, text, json };
}
const get = (path, headers) => ask("GET", path, { headers });
const post = (path, body, headers) => ask("POST", path, { body, headers });
const probe = async (name, want) => assert.equal((await get(`/probe/${name}`)).text, want);
async function logged(what) {
  for (let n = 0; n < 100; n++) { if (log.includes(what)) return; await pause(50); }
  assert.fail(`the log does not say: ${what}`);
}

// Sends these bytes, one after the other, until there is an answer, and returns it.
function raw(pieces) {
  return new Promise((ok, no) => {
    const socket = connect(port, "127.0.0.1", async () => {
      for (const piece of pieces) { if (socket.writable) socket.write(piece); await pause(5); }
    });
    socket.on("data", (d) => { ok(String(d)); socket.destroy(); }).on("error", no).on("close", () => no(new Error("closed without an answer")));
    socket.setTimeout(10_000, () => socket.destroy());
  });
}

const checks = {
  async "a new object gets its schema, and the notes example works"() {
    assert.deepEqual((await get("/notes")).json, []);
    const made = await post("/notes", '{"title":" First ","body":"Grüße 🙂"}', admin);
    assert.equal(made.status, 201);
    assert.equal(made.json.title, "First");
    assert.equal((await get(`/notes/${made.json.id}`)).json.body, "Grüße 🙂");
    assert.equal((await ask("PUT", `/notes/${made.json.id}`, { headers: admin, body: '{"title":"Changed"}' })).json.title, "Changed");
    assert.equal((await ask("DELETE", `/notes/${made.json.id}`, { headers: admin })).status, 204);
    assert.equal((await get(`/notes/${made.json.id}`)).status, 404);
  },
  async "the access rules, problems and headers are those of stinger.http"() {
    const refused = await post("/notes", '{"title":"No"}');
    assert.equal(refused.status, 401);
    assert.equal(refused.json.code, "unauthenticated");
    assert.equal(refused.headers.get("www-authenticate"), "Bearer");
    assert.equal(refused.headers.get("x-request-id"), refused.json.request_id);
    const kept = await get("/notes?limit=0", { "X-Request-Id": "mine-1" });
    assert.equal(kept.json.code, "validation_failed");
    assert.equal(kept.json.request_id, "mine-1");
    assert.equal(kept.headers.get("x-content-type-options"), "nosniff");
    const head = await ask("HEAD", "/notes");
    assert.deepEqual([head.status, head.text], [200, ""]);
  },
  "environment and bindings": () => probe("env", "hello unset unset"),
  "every value survives the way into the database and back": () => probe("values", "exact"),
  "transactions and savepoints are real": () => probe("transactions", "0 [1, 2, 4] Result.Err { error: Error.Busy }"),
  "the crypto of Workers gives the published results": () => probe("crypto", "right"),
  "a bucket stores small and large objects": () => probe("bucket", "stored"),
  "the rate limit binding counts": () => probe("limit", "Option.Some { value: true } Option.Some { value: true } Option.Some { value: false } Option.None"),

  async "Argon2id gives the result of the reference implementation"() {
    const res = await post("/probe/argon2");
    // argon2id -t 2 -k 19456 -p 1 -l 32, made with Node's crypto.argon2Sync.
    assert.equal(res.text, "ae4d8c8b713876044c8347c76986a9b5655944aaacfffe9bea4dff9e7b6a1899");
  },

  async "a trap answers a bare 500, undoes the transaction, and the next request works"() {
    const before = (await get("/probe/count")).text;
    const res = await post("/probe/trap");
    assert.equal(res.status, 500);
    assert.deepEqual(res.json, { status: 500, code: "internal_server_error", title: "Internal Server Error" });
    await logged("the app trapped");
    assert.match(log, /function \d+, trap \d+/);
    assert.equal((await get("/probe/count")).text, before);
    assert.equal((await post("/probe/hold?ms=0&id=100")).text, "held");
  },

  async "requests go on while others wait, and transactions keep apart"() {
    const from = Date.now();
    const waits = await Promise.all([1, 2, 3, 4].map(() => get("/probe/wait?ms=400")));
    assert.ok(waits.every((w) => Number(w.text) >= 399));
    assert.ok(Date.now() - from < 1400, "they waited one after another");
    // Cloudflare lets no other request in while a transaction is open, however long it takes.
    const before = Number((await get("/probe/count")).text);
    const [held, count] = await Promise.all([post("/probe/hold?ms=600&id=101"), pause(100).then(() => get("/probe/count"))]);
    assert.deepEqual([held.text, count.text], ["held", String(before + 1)]);
    const many = await Promise.all(Array.from({ length: 30 }, (_, i) => post(`/probe/hold?ms=5&id=${1000 + i}`)));
    assert.ok(many.every((r) => r.status === 200), "a short queue is no reason to refuse");
  },

  async "inside the object, instances take turns with the database"() {
    registerHooks({ resolve: (name, context, next) => (name === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject {}", shortCircuit: true } : next(name, context)) });
    const { Database } = await import("../workers/host.mjs");
    const done = [];
    const storage = { async transaction(f) { try { await f(); done.push("commit"); } catch (e) { done.push("rollback"); throw e; } } };
    const db = new Database(storage, 30);
    const [a, b, c] = [{}, {}, {}];
    const first = await db.begin(a);
    await assert.rejects(db.begin(a), { message: "busy" });
    await assert.rejects(db.turn(b, false), { message: "busy" });
    await assert.rejects(db.commit(b, first), { message: "gone" });
    const second = db.begin(b);
    const third = db.turn(c, false).then(() => done.push("c"));
    await db.savepoint(a, first, 1, 0);
    await db.savepoint(a, first, 2, 0);
    await db.savepoint(a, first, 1, 2);
    await assert.rejects(db.savepoint(a, first, 2, 1), { message: "gone" });
    await db.commit(a, first);
    assert.deepEqual(done, ["rollback", "rollback", "commit", "commit"]);
    await assert.rejects(db.rollback(a, first), { message: "gone" });
    await second;
    // An instance that ends with an open transaction loses it, and the next one gets its turn.
    await db.abandon(b);
    await third;
    assert.deepEqual(done.slice(4), ["rollback", "c"]);
    assert.equal(db.owner, null);
  },

  async "a header cannot add another"() {
    // U+010A ends in the byte of a line feed.
    const bytes = Buffer.concat([Buffer.from(`POST /notes HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 13\r\nX-Odd: a`), Buffer.from("\u010aAuthorization: Bearer trial"), Buffer.from('\r\n\r\n{"title":"x"}')]);
    const answer = await raw([bytes]);
    assert.match(answer, /^HTTP\/1.1 401 /);
  },

  async "a client that leaves does no harm"() {
    await assert.rejects(fetch(`${base}/probe/hold?ms=200&id=103`, { method: "POST", signal: AbortSignal.timeout(50) }));
    await pause(400);
    assert.equal((await post("/probe/hold?ms=0&id=104")).text, "held");
  },

  async "bodies, headers and responses are limited"() {
    assert.equal((await post("/probe/echo", new Uint8Array(2_999_000).fill(1))).text, "2999000");
    const head = (more) => Buffer.from(`POST /probe/echo HTTP/1.1\r\nHost: x\r\n${more}\r\n\r\n`);
    assert.match(await raw([head("Content-Length: 3000001")]), /^HTTP\/1.1 413 /);
    const chunk = Buffer.concat([Buffer.from("80000\r\n"), Buffer.alloc(0x80000), Buffer.from("\r\n")]);
    assert.match(await raw([head("Transfer-Encoding: chunked"), ...Array(8).fill(chunk)]), /^HTTP\/1.1 413 /);
    assert.equal((await post("/notes", "x".repeat(1_100_000), admin)).json.code, "content_too_large");
    assert.equal((await get("/notes", Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x-${i}`, "y".repeat(7_500)])))).status, 431);
    assert.equal((await get("/probe/big?bytes=3900000")).text.length, 3_900_000);
    assert.equal((await get("/probe/big?bytes=4000001")).json.code, "response_too_large");
  },

  async "fetch sends, reads and gives up"() {
    const seen = [];
    const peer = createServer((req, res) => {
      const parts = [];
      req.on("data", (d) => parts.push(d)).on("end", () => {
        seen.push(`${req.method} ${req.headers["content-type"]} ${Buffer.concat(parts)}`);
        if (req.url === "/slow") return;
        if (req.url === "/stall") { res.write("half"); return; }
        if (req.url === "/away") { res.writeHead(302, { Location: "/elsewhere" }).end(); return; }
        res.writeHead(201, { "X-Test": "yes" });
        res.write("one ");
        setTimeout(() => res.end("two"), 30);
      });
    });
    await new Promise((ok) => peer.listen(0, "127.0.0.1", ok));
    const at = (path) => get(`/probe/fetch?url=${encodeURIComponent(`http://127.0.0.1:${peer.address().port}${path}`)}`);
    try {
      assert.equal((await at("/")).text, "201 yes one two");
      assert.equal(seen[0], 'POST application/json {"a":1}');
      assert.match((await at("/away")).text, /^302 /);
      assert.match((await at("/slow")).text, /Header/i);
      assert.match((await at("/stall")).text, /Idle/i);
      assert.match((await get("/probe/fetch?url=http://127.0.0.1:1/")).text, /failed|refused|transport/i);
      assert.match((await get("/probe/fetch?url=ftp://x/")).text, /http is not allowed/);
    } finally { peer.closeAllConnections(); peer.close(); }
  },

  async "a job runs after the request that enqueued it"() {
    const id = (await post("/probe/chore?text=tea")).text;
    const job = await finished(id);
    assert.equal(job.output, "tea 1");
    const lines = (await get(`/jobs/${id}/logs`, admin)).json.map((l) => l.message);
    assert.deepEqual(lines, ["Attempt 1 started", "remembering", "Attempt 1 completed"]);
  },

  async "a job that traps runs again when the cron trigger finds its time is up"() {
    const id = (await post("/probe/chore?text=trap")).text;
    const other = (await post("/probe/chore?text=milk")).text;
    assert.equal((await finished(other)).output, "milk 1");
    assert.equal((await get(`/jobs/${id}`, admin)).json.job.state, "active");
    await pause(1100);
    assert.equal((await get("/__scheduled?cron=*+*+*+*+*")).status, 200);
    assert.equal((await finished(id)).output, "trap 2");
  },
};

async function finished(id) {
  for (let n = 0; n < 100; n++) {
    const { json } = await get(`/jobs/${id}`, admin);
    if (json.job.state === "completed") return json;
    await pause(50);
  }
  assert.fail(`the job ${id} did not finish`);
}

async function releases() {
  const refused = async () => { const r = await get("/notes"); return [r.status, r.json.code]; };
  await start({ MORE: "destructive" });
  assert.deepEqual(await refused(), [503, "migration_approval_required"]);
  await logged("MIGRATION_APPROVAL to ");
  const hash = log.match(/MIGRATION_APPROVAL to ([0-9a-f]{64})/)[1];
  assert.match(log, /DROP TABLE children/);
  await start({ MORE: "destructive", MIGRATION_APPROVAL: "0".repeat(64) });
  assert.deepEqual(await refused(), [503, "migration_approval_required"]);
  // The release before still serves: nothing was changed.
  await start();
  assert.equal((await get("/notes")).status, 200);
  await start({ MORE: "destructive", MIGRATION_APPROVAL: hash });
  assert.equal((await get("/notes")).status, 200);
  // Another history: this release has other SQL for version 4.
  await start({ MORE: "safe", MIGRATION_APPROVAL: hash });
  assert.deepEqual(await refused(), [503, "migration_history"]);
}

async function safe() {
  rmSync(`${here}build/state`, { recursive: true, force: true });
  await start();
  assert.equal((await get("/notes")).status, 200);
  await start({ MORE: "safe" });
  assert.equal((await get("/notes")).status, 200);
  await logged('"applied":1');
}

const only = process.argv[2];
try {
  rmSync(`${here}build/state`, { recursive: true, force: true });
  await start();
  for (const [name, check] of Object.entries(checks)) {
    if (only && !name.includes(only)) continue;
    await check();
    console.log(`ok   ${name}`);
  }
  if (!only || "migrations".includes(only)) {
    await releases();
    console.log("ok   a destructive migration waits for approval of exactly that plan");
    await safe();
    console.log("ok   a safe migration of a later release is applied by itself");
  }
  console.log("trial: passed");
  process.exit(0);
} catch (e) {
  console.error(log.slice(-3000));
  console.error(e);
  process.exit(1);
}
