# Connecting to stinger.files and stinger.limits

These two packages were not on the branch this one was made on. Once they are in one tree:

1. `packages/files/files.blood`: an `Upload` can only be made in its own namespace, so it needs

   ```blood
   /// For a storage layer of another package. `id` is whatever it knows the upload by.
   pub fn Upload.of(id: str, key: Key, content_type: str) -> Upload { Upload { id: id.clone(), key: key.clone(), content_type: media_type(content_type), size: 0 } }
   pub fn Upload.id(upload: Upload) -> view str { upload.id }
   pub fn Upload.into_id(move upload: Upload) -> str { let Upload { id, .. } = move upload; id }
   ```

2. `packages/workers/package.blood`: depend on `stinger.files` and `stinger.limits`, each with the `caps` of `stinger.http`.

3. `packages/workers/joined.blood` is the file below. It was compiled against `feat/files` and `feat/kv`, and its files and limits were used in
   workerd.

An app then provides `R2("BUCKET"), BucketFiles` and `RateLimits, BindingLimits, CloudflarePeer, stinger.limits.Client.Behind(Proxies.parse([])?)`.

Downloads that `stinger.http.Streams` sends in pieces need one more thing: `answer` would have to pull the pieces and hand them to the host, which
keeps the instance until the client has them all. Until then such a response is a 500.

```blood
namespace stinger.workers

/// Files in an R2 bucket.
pub layer BucketFiles: stinger.files.Files needs { Bucket } {
    fn head(key: stinger.files.Key) -> Option<stinger.files.Object> fails { stinger.files.Fault } {
        match files(try Bucket.head(key.as_str().to_owned()))? { .Some(s) => .Some(object(s)?), .None => .None }
    }
    fn read(o: stinger.files.Object, at: u64, most: u64, mut out: std.bytes.Bytes) fails { stinger.files.Fault } {
        if at >= o.size || most == 0 { return }
        out.push_bytes(files(try Bucket.read(o.key.as_str().to_owned(), o.version, at, std.num.min(most, o.size - at)))?)
    }
    fn begin(key: stinger.files.Key, content_type: str) -> stinger.files.Upload fails { stinger.files.Fault } {
        let id = files(try Bucket.begin(key.as_str().to_owned(), if content_type == "" { stinger.files.DEFAULT_TYPE } else { content_type }))?
        stinger.files.Upload.of("$id", key, content_type)
    }
    fn append(mut upload: stinger.files.Upload, bytes: [u8]) fails { stinger.files.Fault } { files(try Bucket.append(number(upload.id().to_owned()), bytes))? }
    fn finish(move upload: stinger.files.Upload) -> stinger.files.Object fails { stinger.files.Fault } { object(files(try Bucket.finish(number(stinger.files.Upload.into_id(move upload))))?)? }
    fn abort(move upload: stinger.files.Upload) { Bucket.abort(number(stinger.files.Upload.into_id(move upload))) }
    /// R2 cannot rename. When this fails between the two steps, the object is under both keys.
    fn rename(r#from: stinger.files.Key, to: stinger.files.Key) fails { stinger.files.Fault } {
        let (old, new) = (r#from.as_str().to_owned(), to.as_str().to_owned())
        if old == new { if files(try Bucket.head(old))? is .None { fail .Missing }; return }
        files(try Bucket.copy(old, new))?
        files(try Bucket.delete([old]))?
    }
    fn delete(keys: [stinger.files.Key]) fails { stinger.files.Fault } {
        let names: Vec<str> = [k.as_str().to_owned() for k in keys]
        files(try Bucket.delete(names))?
    }
    fn list(q: stinger.files.Query) -> stinger.files.Page fails { stinger.files.Fault } {
        let l = files(try Bucket.list(q.prefix, q.by_folder, q.cursor, q.limit))?
        let objects: Vec<stinger.files.Object> = []
        for s in l.objects { objects.push(object(s)?) }
        stinger.files.Page { objects, folders: l.folders.clone(), cursor: l.cursor.clone() }
    }
}

priv fn number(id: str) -> u64 { std.num.parse_u64(id) ?? 0 }
priv fn files<T>(move answer: Result<T, BucketFault>) -> T fails { stinger.files.Fault } {
    match move answer {
        .Ok(v) => v,
        .Err(e) => fail match e { .Missing => stinger.files.Fault.Missing, .Changed => .Changed, .TooLong => .TooLong, .Unavailable { cause } => .Unavailable { cause: cause.clone() } },
    }
}
priv fn object(s: Stored) -> stinger.files.Object fails { stinger.files.Fault } {
    let key = stinger.files.Key.parse(s.key) catch { stinger.files.BadKey { .. } => fail .Unavailable { cause: "the bucket has an object with the name ${s.key}" } }
    stinger.files.Object { key, size: s.size, content_type: s.content_type.clone(), modified: s.modified, version: s.version.clone() }
}

/// Counts with the rate limit bindings whose names are those of the limits. `max` and `window_s` are
/// only for people: the numbers that hold are in the configuration of the binding. A limit without a
/// binding refuses everything.
pub layer BindingLimits: stinger.limits.Store needs { Limiter } {
    fn hit(limit: stinger.limits.Limit, key: str) -> stinger.limits.Verdict { stinger.limits.Verdict { allowed: Limiter.hit(limit.name, key) ?? false } }
}

/// The client as Cloudflare saw it. Clients cannot forge this header: Cloudflare replaces it. Only
/// for an app that runs on Workers.
pub layer CloudflarePeer: stinger.limits.Peer { fn address(req: http.Request) -> Option<str> { req.header("CF-Connecting-IP") } }
```
