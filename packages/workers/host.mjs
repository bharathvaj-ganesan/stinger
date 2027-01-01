// The JavaScript side of stinger.workers. It runs one app, compiled to WebAssembly, in a Durable
// Object, and answers what the app asks for. It has no dependencies. The app is synchronous: while it
// waits for something here, JavaScript Promise Integration suspends it and other requests go on.
import { DurableObject } from "cloudflare:workers";

const DEFAULTS = {
  // The variable that the Durable Object is bound to, and the name of the one object.
  binding: "APP",
  object: "app",
  // Bytes of a request body, of its headers, and of a response.
  maxBody: 4 * 1024 * 1024,
  maxHeaders: 64 * 1024,
  maxResponse: 16 * 1024 * 1024,
  // Requests the app works on at once. Each has a memory of its own, and an object has 128 MiB.
  instances: 4,
  // Requests that may wait for one of these, and how long.
  maxWaiting: 100,
  waitMs: 10_000,
  // How long a statement waits for the transaction of another request.
  busyMs: 5_000,
};
// An instance that grew beyond this is not used again, because WebAssembly never gives memory back.
const MAX_MEMORY = 32 * 1024 * 1024;
// Bytes that one query may return.
const MAX_ROWS = 32 * 1024 * 1024;
const PART = 5 * 1024 * 1024;

const utf8 = new TextEncoder();
const text = new TextDecoder();

// Little-endian numbers, and texts and bytes after their length.
class Writer {
  constructor() { this.parts = []; this.length = 0; }
  raw(bytes) { this.parts.push(bytes); this.length += bytes.length; return this; }
  u8(n) { return this.raw(Uint8Array.of(n)); }
  u32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return this.raw(b); }
  u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return this.raw(b); }
  f64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); return this.raw(b); }
  bytes(b) { return this.u32(b.length).raw(b); }
  str(s) { return this.bytes(utf8.encode(s)); }
  join() {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const p of this.parts) { out.set(p, at); at += p.length; }
    return out;
  }
}

class Reader {
  constructor(bytes) { this.all = bytes; this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); this.at = 0; }
  u8() { return this.view.getUint8(this.at++); }
  u32() { this.at += 4; return this.view.getUint32(this.at - 4, true); }
  u64() { this.at += 8; return Number(this.view.getBigUint64(this.at - 8, true)); }
  f64() { this.at += 8; return this.view.getFloat64(this.at - 8, true); }
  bytes() { const n = this.u32(); this.at += n; return this.all.subarray(this.at - n, this.at); }
  str() { return text.decode(this.bytes()); }
}

const latin1 = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return s; };
// What the app reads as the reason of a failure.
class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };
const within = (ms, promise, why) => {
  if (!(ms > 0)) return promise;
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Refused(why)), Math.min(ms, 2 ** 31 - 1)); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
};

// The database of the object. Everyone shares one connection, so while an instance has a transaction
// open, the others wait: they would write into it. Cloudflare also holds back new requests meanwhile.
export class Database {
  constructor(storage, busyMs) {
    this.storage = storage;
    this.busyMs = busyMs;
    this.owner = null;
    this.stack = [];
    this.waiting = [];
    this.ids = 0;
    this.columns = new Map();
  }

  // Waits for the database, and gives it to `instance` if it wants to keep it.
  async turn(instance, keep) {
    if (this.owner !== null) {
      const place = {};
      const turn = new Promise((ok) => { place.go = ok; });
      place.keep = keep ? instance : null;
      this.waiting.push(place);
      try { await within(this.busyMs, turn, "busy"); } catch (e) {
        const at = this.waiting.indexOf(place);
        if (at >= 0) this.waiting.splice(at, 1);
        else if (keep) this.release();
        throw e;
      }
    } else if (keep) this.owner = instance;
  }

  release() {
    this.owner = null;
    this.stack = [];
    while (this.owner === null && this.waiting.length > 0) {
      const next = this.waiting.shift();
      this.owner = next.keep;
      next.go();
    }
  }

  // Cloudflare has transactions only around a function. This one lasts until it is told its end.
  // One inside of another is a savepoint.
  open() {
    return new Promise((opened, failed) => {
      const t = {};
      const end = new Promise((ok, no) => { t.commit = ok; t.rollback = () => no(t); });
      t.done = this.storage.transaction(async () => { opened(t); await end; });
      t.done.catch(failed);
    });
  }
  async commitTop() { const { t } = this.stack.pop(); t.commit(); await t.done; }
  async rollbackTop() { const { t } = this.stack.pop(); t.rollback(); await t.done.catch((e) => { if (e !== t) throw e; }); }

  async begin(instance) {
    if (this.owner === instance) refuse("busy");
    await this.turn(instance, true);
    try { this.stack.push({ id: ++this.ids, seq: 0, t: await this.open() }); } catch (e) { this.release(); throw e; }
    return this.ids;
  }
  check(instance, id) { if (this.owner !== instance || this.stack[0]?.id !== id) refuse("gone"); }
  async commit(instance, id) {
    this.check(instance, id);
    try { while (this.stack.length > 0) await this.commitTop(); } catch (e) { await this.abandon(instance); throw e; }
    this.release();
  }
  async rollback(instance, id) { this.check(instance, id); await this.abandon(instance); }
  async savepoint(instance, id, seq, op) {
    this.check(instance, id);
    if (op === 0) { this.stack.push({ id, seq, t: await this.open() }); return; }
    const at = this.stack.findLastIndex((s) => s.seq === seq);
    if (at < 1) refuse("gone");
    while (this.stack.length > at) await (op === 1 ? this.commitTop() : this.rollbackTop());
    // A savepoint that was rolled back to is still there.
    if (op === 2) this.stack.push({ id, seq, t: await this.open() });
  }
  // Undoes whatever `instance` left open.
  async abandon(instance) {
    if (this.owner !== instance) return;
    try { while (this.stack.length > 0) await this.rollbackTop(); } finally { this.release(); }
  }

  async query(instance, q) {
    const mode = q.u8();
    const id = q.u64();
    const sql = q.str();
    const params = [];
    for (let n = q.u32(); n > 0; n--) {
      const kind = q.u8();
      params.push(kind === 0 ? null : kind === 1 ? q.str() : kind === 2 ? q.bytes().slice().buffer : q.f64());
    }
    if (id !== 0) this.check(instance, id);
    // Waiting for its own transaction would take for ever.
    else if (this.owner === instance) refuse("busy");
    else await this.turn(instance, false);
    return this.run(mode, sql, params);
  }

  run(mode, sql, params) {
    const db = this.storage.sql;
    const out = new Writer();
    if (mode === 0 || mode === 4) {
      db.exec(sql, ...params).toArray();
      if (mode === 4) this.columns.clear();
      return out.u64(mode === 0 ? db.exec("SELECT changes() AS n").one().n : 0);
    }
    let names;
    let cursor;
    if (mode === 3) {
      names = this.columns.get(sql);
      if (!names) {
        names = db.exec(`SELECT * FROM (\n${sql}\n) LIMIT 0`, ...params).columnNames;
        if (this.columns.size >= 500) this.columns.clear();
        this.columns.set(sql, names);
      }
      const ids = names.map((_, i) => `c${i}`);
      const marked = ids.map((c) => `CASE typeof(${c}) WHEN 'integer' THEN 'i'||${c} WHEN 'text' THEN 't'||${c} ELSE ${c} END`);
      cursor = db.exec(`WITH q(${ids}) AS (\n${sql}\n) SELECT ${marked} FROM q`, ...params);
    } else {
      cursor = db.exec(sql, ...params);
      names = cursor.columnNames;
    }
    const rows = new Writer();
    let count = 0;
    for (const row of cursor.raw()) {
      count++;
      for (const v of row) {
        if (v === null) rows.u8(0);
        else if (typeof v === "string") {
          if (mode === 1) rows.u8(1).str(v);
          else rows.u8(v[0] === "i" ? 4 : 1).str(v.slice(1));
        } else if (typeof v === "number") {
          // Only the answer to a `PRAGMA` and the like comes as it is.
          if (mode === 1 && Number.isSafeInteger(v)) rows.u8(4).str(String(v));
          else rows.u8(3).f64(v);
        } else rows.u8(2).bytes(new Uint8Array(v));
      }
      if (rows.length > MAX_ROWS) { console.error("stinger: a query returned more than 32 MiB"); refuse("usage"); }
    }
    out.u32(names.length);
    for (const n of names) out.str(n);
    return out.u32(count).raw(rows.join());
  }
}

const HASHES = { 256: "SHA-256", 384: "SHA-384", 512: "SHA-512" };
const base64url = (bytes) => btoa(latin1(bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

// One copy of the app with its memory. It works on one thing at a time.
class Instance {
  constructor(app) {
    this.app = app;
    const env = {
      stinger_ask: new WebAssembly.Suspending((what, at, n) => this.ask(what, at, n)),
      stinger_take: (at, n) => { this.memory(at, n).set(this.answer.subarray(0, n >>> 0)); this.answer = null; },
      stinger_tell: (what, at, n) => this.tell(what, this.memory(at, n).slice()),
      stinger_now: () => Date.now(),
    };
    this.wasm = new WebAssembly.Instance(app.module, { env }).exports;
    this.wasm.__wasm_call_ctors?.();
  }

  memory(at, n) { return new Uint8Array(this.wasm.memory.buffer, at >>> 0, n >>> 0); }

  // Runs an exported function and returns what it replied. When it traps, this instance is done for.
  async call(name, bytes) {
    this.reply = null;
    this.work = false;
    this.bodies = new Map();
    this.uploads = new Map();
    this.ids = 0;
    try {
      const args = [];
      if (bytes) {
        const at = this.wasm.blood_alloc(Math.max(bytes.length, 1), 16) >>> 0;
        if (at === 0) throw new Error("no memory");
        this.memory(at, bytes.length).set(bytes);
        args.push(at, bytes.length);
      }
      await WebAssembly.promising(this.wasm[name])(...args);
      if (bytes) this.wasm.blood_free(args[0], Math.max(bytes.length, 1));
      if (this.reply === null) throw new Error("no reply");
      return this.reply;
    } catch (e) {
      this.broken = true;
      // The client is told nothing of this.
      console.error(JSON.stringify({ level: "error", target: "stinger.workers", msg: "the app trapped", in: name, where: this.trap(), cause: String(e) }));
      throw e;
    } finally {
      await this.tidy();
    }
  }

  async tidy() {
    await this.app.database.abandon(this).catch((e) => console.error(`stinger: ${e}`));
    for (const id of this.bodies.keys()) this.closeBody(id);
    for (const u of this.uploads.values()) await u.parts?.abort().catch(() => {});
    if (this.wasm.memory.buffer.byteLength > MAX_MEMORY) this.broken = true;
  }

  // Where it trapped. Blood leaves a code for why, and the name of the function or, in a release
  // build, its number.
  trap() {
    try {
      const at = this.wasm.__blood_last_trap_ptr() >>> 0;
      const v = new DataView(this.wasm.memory.buffer, at, 16);
      const length = v.getUint32(12, true);
      const where = length > 0 ? text.decode(this.memory(v.getUint32(8, true), Math.min(length, 500))) : `function ${v.getUint32(8, true)}`;
      return `${where}, trap ${v.getUint32(0, true)}, expression ${v.getUint32(4, true)}`;
    } catch { return ""; }
  }

  tell(what, message) {
    if (what === 1) {
      const line = text.decode(message.subarray(1));
      if (message[0] >= 17) console.error(line); else if (message[0] >= 13) console.warn(line); else console.log(line);
    } else if (what === 2) this.reply = message;
    else if (what === 3) this.work = true;
  }

  // Never throws, because that would count as a trap.
  ask(what, at, n) {
    const keep = (out) => { this.answer = new Writer().u8(0).raw(out ? out.join() : new Uint8Array()).join(); return this.answer.length; };
    const fail = (e) => {
      this.answer = new Writer().u8(1).raw(utf8.encode(String(e?.message ?? e))).join();
      return this.answer.length;
    };
    try {
      const out = this.does(what, new Reader(this.memory(at, n).slice()));
      return out instanceof Promise ? out.then(keep, fail) : keep(out);
    } catch (e) { return fail(e); }
  }

  does(what, q) {
    const db = this.app.database;
    switch (what) {
      case 1: {
        const out = new Uint8Array(Math.min(q.u32(), 1024 * 1024));
        for (let i = 0; i < out.length; i += 65536) crypto.getRandomValues(out.subarray(i, i + 65536));
        return new Writer().bytes(out);
      }
      case 2: {
        const name = text.decode(q.all);
        const value = Object.hasOwn(this.app.env, name) ? this.app.env[name] : undefined;
        return typeof value === "string" ? new Writer().str(value) : refuse("unset");
      }
      case 3: { const ms = q.u64(); return new Promise((ok) => setTimeout(ok, Math.min(ms, 2 ** 31 - 1))); }
      case 10: return db.query(this, q);
      case 11: return this.script(text.decode(q.all));
      case 12: return db.begin(this).then((id) => new Writer().u64(id));
      case 13: return db.commit(this, q.u64());
      case 14: return db.rollback(this, q.u64());
      case 15: return db.savepoint(this, q.u64(), q.u64(), q.u64());
      case 20: return this.fetch(q);
      case 21: return this.readBody(q.u32(), q.u32());
      case 22: return this.closeBody(q.u32());
      case 30: return this.hmac(q);
      case 31: return this.pbkdf2(q);
      case 32: return this.verify({ name: "Ed25519" }, "raw", q.bytes(), q);
      case 33: return this.verify({ name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" }, "raw", Uint8Array.of(4, ...q.bytes()), q);
      case 34: return this.verifyRsa(q);
      case 50: return this.limit(q.str(), q.str());
      default: return what >= 40 && what < 50 ? this.bucket(what, q) : refuse("unknown question");
    }
  }

  async script(sql) {
    const db = this.app.database;
    if (db.owner === this) refuse("busy");
    await db.turn(this, false);
    db.columns.clear();
    this.app.ctx.storage.transactionSync(() => { this.app.ctx.storage.sql.exec(sql).toArray(); });
  }

  async fetch(q) {
    const method = q.str();
    const url = q.str();
    const [headersMs, idleMs, totalMs] = [q.u64(), q.u64(), q.u64()];
    const headers = new Headers();
    for (let n = q.u32(); n > 0; n--) { const name = q.str(); headers.append(name, latin1(q.bytes())); }
    const body = q.bytes();
    const abort = new AbortController();
    const until = totalMs > 0 ? Date.now() + totalMs : Infinity;
    let res;
    try {
      const sent = fetch(url, { method, headers, body: body.length > 0 ? body.slice() : undefined, redirect: "manual", signal: abort.signal });
      res = await within(headersMs > 0 ? Math.min(headersMs, totalMs || Infinity) : totalMs, sent, headersMs > 0 ? "headers" : "total");
    } catch (e) { abort.abort(); throw e; }
    const id = ++this.ids;
    this.bodies.set(id, { reader: res.body?.getReader(), rest: new Uint8Array(), abort, idleMs, until });
    const pairs = [];
    for (const [name, value] of res.headers) {
      // `fetch` unpacks the body, so what these say is no longer true.
      if (res.headers.has("content-encoding") && (name === "content-encoding" || name === "content-length")) continue;
      if (name !== "set-cookie") pairs.push([name, value]);
    }
    for (const value of res.headers.getSetCookie()) pairs.push(["set-cookie", value]);
    const out = new Writer().u32(id).u32(res.status).u32(pairs.length);
    for (const [name, value] of pairs) out.str(name).str(value);
    return out;
  }

  async readBody(id, most) {
    const b = this.bodies.get(id) ?? refuse("read: the body is closed");
    while (b.rest.length === 0 && b.reader) {
      const left = b.until - Date.now();
      if (left <= 0) refuse("total");
      const idle = b.idleMs > 0 && b.idleMs < left;
      let step;
      try { step = await within(idle ? b.idleMs : left === Infinity ? 0 : left, b.reader.read(), idle ? "idle" : "total"); } catch (e) {
        if (e instanceof Refused) throw e;
        refuse(`read: ${e}`);
      }
      if (step.done) b.reader = undefined; else b.rest = step.value;
    }
    const chunk = b.rest.subarray(0, most);
    b.rest = b.rest.subarray(most);
    return new Writer().u8(b.rest.length === 0 && !b.reader ? 1 : 0).bytes(chunk);
  }

  closeBody(id) {
    const b = this.bodies.get(id);
    this.bodies.delete(id);
    if (b?.reader) { b.reader.cancel().catch(() => {}); b.abort.abort(); }
  }

  async hmac(q) {
    const hash = HASHES[q.u32()];
    // WebCrypto refuses an empty key, and HMAC fills keys up with zeros.
    const given = q.bytes();
    const key = await crypto.subtle.importKey("raw", given.length > 0 ? given : new Uint8Array(1), { name: "HMAC", hash }, false, ["sign"]);
    return new Writer().bytes(new Uint8Array(await crypto.subtle.sign("HMAC", key, q.bytes())));
  }

  async pbkdf2(q) {
    const iterations = q.u32();
    const length = q.u32();
    const key = await crypto.subtle.importKey("raw", q.bytes(), "PBKDF2", false, ["deriveBits"]);
    return new Writer().bytes(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: q.bytes(), iterations }, key, length * 8)));
  }

  async verify(algorithm, format, data, q) {
    const key = await crypto.subtle.importKey(format, data, algorithm, false, ["verify"]);
    const signature = q.bytes();
    return new Writer().u8((await crypto.subtle.verify(algorithm, key, signature, q.bytes())) ? 1 : 0);
  }

  verifyRsa(q) {
    const pss = q.u8() === 1;
    const bits = [256, 384, 512][q.u8()];
    const e = base64url(q.bytes());
    const n = base64url(q.bytes());
    const algorithm = { name: pss ? "RSA-PSS" : "RSASSA-PKCS1-v1_5", hash: HASHES[bits], saltLength: bits / 8 };
    return this.verify(algorithm, "jwk", { kty: "RSA", n, e }, q);
  }

  async limit(binding, key) { return new Writer().u8((await this.app.env[binding].limit({ key })).success ? 1 : 0); }

  async bucket(what, q) {
    if (what >= 43 && what <= 45) return this.upload(what, q);
    const r2 = this.app.env[q.str()] ?? refuse("there is no such bucket");
    const names = [];
    for (let n = q.u32(); n > 0; n--) names.push(q.str());
    const [key, second] = names;
    if (what !== 47 && what !== 48 && names.slice(0, what === 46 ? 2 : 1).some((k) => utf8.encode(k).length > 1024)) refuse("too long");
    switch (what) {
      case 40: { const o = await r2.head(key); return o ? this.stored(new Writer().u8(1), o) : new Writer().u8(0); }
      case 41: {
        const offset = q.u64();
        let o;
        try { o = await r2.get(key, { range: { offset, length: Math.min(q.u64(), 16 * 1024 * 1024) } }); } catch (e) {
          // R2 refuses to read behind the end, which another version may have elsewhere.
          const now = await r2.head(key);
          if (now?.version === second && offset < now.size) throw e;
          if (now?.version === second) return new Writer().bytes(new Uint8Array());
        }
        if (o?.version !== second) { await o?.body.cancel(); refuse("changed"); }
        return new Writer().bytes(new Uint8Array(await o.arrayBuffer()));
      }
      case 42: {
        const id = ++this.ids;
        this.uploads.set(id, { r2, key, type: second, held: [], size: 0, parts: null, done: [] });
        return new Writer().u64(id);
      }
      case 46: {
        const o = (await r2.get(key)) ?? refuse("missing");
        await r2.put(second, o.body, { httpMetadata: o.httpMetadata });
        return;
      }
      case 47: await r2.delete(names); return;
      case 48: {
        const [prefix, delimiter, cursor] = names;
        const page = await r2.list({ prefix, delimiter: delimiter || undefined, cursor: cursor || undefined, limit: q.u32(), include: ["httpMetadata"] });
        const out = new Writer().u32(page.objects.length);
        for (const o of page.objects) this.stored(out, o);
        out.u32(page.delimitedPrefixes.length);
        for (const p of page.delimitedPrefixes) out.str(p);
        return out.str(page.truncated ? page.cursor : "");
      }
    }
  }

  stored(out, o) { return out.str(o.key).u64(o.size).str(o.httpMetadata?.contentType ?? "").u64(o.uploaded.getTime()).str(o.version); }

  // R2 takes an object at once, or in parts of one size, of which only the last may be smaller.
  async upload(what, q) {
    const id = q.u64();
    const u = this.uploads.get(id) ?? refuse("the upload has ended");
    const options = { httpMetadata: { contentType: u.type } };
    if (what === 45) { this.uploads.delete(id); await u.parts?.abort(); return; }
    if (what === 43) {
      u.held.push(q.bytes());
      u.size += u.held.at(-1).length;
      if (u.size <= PART) return;
      u.parts ??= await u.r2.createMultipartUpload(u.key, options);
      let all = new Writer();
      for (const h of u.held) all.raw(h);
      all = all.join();
      while (all.length > PART) { u.done.push(await u.parts.uploadPart(u.done.length + 1, all.subarray(0, PART))); all = all.subarray(PART); }
      u.held = [all.slice()];
      u.size = all.length;
      return;
    }
    const all = new Writer();
    for (const h of u.held) all.raw(h);
    let o;
    if (u.parts) {
      u.done.push(await u.parts.uploadPart(u.done.length + 1, all.join()));
      o = await u.parts.complete(u.done);
    } else o = await u.r2.put(u.key, all.join(), options);
    this.uploads.delete(id);
    return this.stored(new Writer(), { key: o.key, size: o.size, version: o.version, uploaded: o.uploaded, httpMetadata: options.httpMetadata });
  }
}

const TITLES = { 400: "Bad Request", 413: "Content Too Large", 431: "Request Header Fields Too Large", 500: "Internal Server Error", 503: "Service Unavailable" };
// What the host answers itself, in the form of stinger.http.
function problem(status, code) {
  const headers = { "Content-Type": "application/problem+json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  if (status === 503) headers["Retry-After"] = "1";
  return new Response(JSON.stringify({ status, code, title: TITLES[status] }), { status, headers });
}

// The bytes of a body, or null when there are too many.
async function readAll(body, most) {
  const all = new Writer();
  if (!body) return all.join();
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return all.join();
    if (all.length + value.length > most) { await reader.cancel(); return null; }
    all.raw(value);
  }
}

/** The class of the Durable Object that runs `module`, the app compiled to WebAssembly. */
export function appObject(module, options = {}) {
  const limits = { ...DEFAULTS, ...options };
  return class extends DurableObject {
    constructor(ctx, env) {
      super(ctx, env);
      this.module = module;
      this.database = new Database(ctx.storage, limits.busyMs);
      this.free = [];
      this.busy = 0;
      this.queue = [];
    }

    // Lends an instance to `use`. Null when there is none in time.
    async with(use) {
      if (this.busy >= limits.instances) {
        if (this.queue.length >= limits.maxWaiting) return null;
        const place = {};
        const turn = new Promise((ok) => { place.go = ok; });
        this.queue.push(place);
        try { await within(limits.waitMs, turn, "busy"); } catch {
          const at = this.queue.indexOf(place);
          if (at >= 0) { this.queue.splice(at, 1); return null; }
        }
      } else this.busy++;
      let instance;
      try {
        instance = this.free.pop() ?? new Instance(this);
        return await use(instance);
      } finally {
        if (instance && !instance.broken) this.free.push(instance);
        // Whoever waits takes this place over.
        if (this.queue.length > 0) this.queue.shift().go(); else this.busy--;
      }
    }

    // Migrates the database once. The code of a refusal, or "" when the app may serve.
    ready() {
      this.started ??= (async () => {
        try {
          const reply = await this.with((i) => i.call("stinger_start"));
          if (reply === null) { this.started = undefined; return "overloaded"; }
          if (reply[0] === 1) return "";
          const code = new Reader(reply.subarray(1)).str();
          if (code === "database_unavailable") this.started = undefined;
          return code;
        } catch { this.started = undefined; return "start_failed"; }
      })();
      return this.started;
    }

    async fetch(request) {
      try {
        if (Number(request.headers.get("content-length") ?? 0) > limits.maxBody) return problem(413, "content_too_large");
        const url = new URL(request.url);
        let head = `${request.method} ${url.pathname}${url.search} HTTP/1.1\r\nhost: ${url.host}\r\n`;
        for (const [name, value] of request.headers) {
          if (!["host", "content-length", "transfer-encoding", "connection"].includes(name)) head += `${name}: ${value}\r\n`;
        }
        if (head.length > limits.maxHeaders) return problem(431, "headers_too_large");
        const refused = await this.ready();
        if (refused !== "") return problem(503, refused);
        const body = await readAll(request.body, limits.maxBody);
        if (body === null) return problem(413, "content_too_large");
        if (body.length > 0 || request.body) head += `content-length: ${body.length}\r\n`;
        const wire = new Writer().raw(utf8.encode(`${head}\r\n`)).raw(body).join();
        let work = false;
        const reply = await this.with(async (i) => { const r = await i.call("stinger_fetch", wire); work = i.work; return r; });
        if (reply === null) return problem(503, "overloaded");
        if (work) this.runJobs();
        return this.respond(request, new Reader(reply));
      } catch (e) {
        console.error(JSON.stringify({ level: "error", target: "stinger.workers", msg: "a request failed", cause: String(e) }));
        return problem(500, "internal_server_error");
      }
    }

    respond(request, r) {
      const status = r.u32();
      const headers = new Headers();
      const type = r.str();
      for (const line of r.str().split("\r\n")) {
        const colon = line.indexOf(":");
        if (colon > 0 && line.slice(0, colon).toLowerCase() !== "content-length") headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
      }
      if (type !== "") headers.set("Content-Type", type);
      const body = r.bytes();
      if (body.length > limits.maxResponse) { console.error(`stinger: a response of ${body.length} bytes was refused`); return problem(500, "response_too_large"); }
      const bare = request.method === "HEAD" || [204, 205, 304].includes(status);
      return new Response(bare ? null : body, { status, headers });
    }

    /** Runs the jobs that are due until none is left. The cron trigger calls it, and so does every
        request that enqueued one. */
    async runJobs() {
      this.again = true;
      this.working ??= (async () => {
        try {
          while (this.again) {
            this.again = false;
            if ((await this.ready()) !== "") return;
            let more = true;
            while (more) {
              const reply = await this.with(async (i) => {
                if (!i.wasm.stinger_tick) return [0];
                const r = await i.call("stinger_tick");
                this.again ||= i.work;
                return r;
              });
              more = reply !== null && reply[0] === 1;
            }
          }
          // A job that traps waits for its timeout, and the others for the next trigger.
        } catch { /* `call` has logged it */ } finally { this.working = undefined; }
      })();
      this.ctx.waitUntil(this.working);
      await this.working;
    }
  };
}

/** The Worker in front of the object: it passes every request on, and cron triggers run the jobs. */
export function appWorker(options = {}) {
  const { binding, object } = { ...DEFAULTS, ...options };
  const app = (env) => env[binding].get(env[binding].idFromName(object));
  return {
    async fetch(request, env) {
      try { return await app(env).fetch(request); } catch (e) {
        console.error(`stinger: the object did not answer: ${e}`);
        return problem(503, "unavailable");
      }
    },
    async scheduled(_event, env) { await app(env).runJobs(); },
  };
}
