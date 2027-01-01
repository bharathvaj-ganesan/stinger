# AI models

`stinger.ai` asks language models: Anthropic, OpenAI, Gemini, anything that speaks OpenAI's API, Cloudflare AI Gateway and
tiny-ai-gateway. It is in every project but not connected, because it needs a key of yours and a way to make HTTPS calls.

**It was never tried with a real key**, only against made-up answers and the providers' refusals. Try what you need first.

## Connect it

1. Add to the `deps` in `server/package.blood`:

   ```blood
   Dep { name: "stinger.ai", caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
   Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
   Dep { name: "tls.awslc", source: .Blood, caps: [.Clock, .Fs, .Random], allow_ffi: true }
   ```

   and the first of these lines to `app/package.blood`, if code in `app/` asks models. Then run `blood pkg lock`.

2. In `server/main.blood`, provide the layers next to the database:

   ```blood
   provide { tls.awslc.Sys, tls.awslc.Live, http.DnsLookup, http.Client.Live, stinger.ai.Models.Live, sql.sqlite.Open(env.database_url, .{ readers: 4 }) } {
   ```

3. In `server/app.blood`, let `run` and `serve` pass it on: `needs { stinger.start.Machine, sql.Db, stinger.ai.Models }`.

A layer of yours that says `needs { stinger.ai.Models }` can now ask.

## Ask

```blood
fn translate(text: str, key: str) -> str needs { stinger.ai.Models } fails { stinger.ai.Failure } {
    let account = stinger.ai.Account.new(.Anthropic, key)
    let model = stinger.ai.Model.new(account, "claude-sonnet-5-6")
    stinger.ai.complete(model, "Translate to French: $text")?
}
```

To get a value and not a text, describe it as a type. Comments reach the model:

```blood
/// A name and an age, as the text gives them.
@derive(std.Json, std.JsonSchema)
struct Person { name: str, age: u64 }

fn person_in(model: stinger.ai.Model, text: str) -> Person needs { stinger.ai.Models } fails { stinger.ai.Failure } {
    stinger.ai.object<Person>(model, stinger.ai.Request.ask(text))?
}
```

Conversations, streaming, tools, images and PDFs, embeddings, spare models when one is down, and several accounts that an owner sets
up are all in `vendor/stinger/ai/README.md`.

A model can take minutes. Ask in [a job](jobs.md) when nobody has to wait for the answer.

## Test it

Play the model, so that tests need no key and cost nothing:

```blood
test "a model that is played" {
    provide { stinger.ai.Models.Scripted([.Text { text: "Bonjour" }]) } {
        assert translate("Hello", "no-key")? == "Bonjour"
    }
}
```
