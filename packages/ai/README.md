# stinger.ai

Language models from Blood: Anthropic, OpenAI, Gemini, any OpenAI-compatible endpoint, Cloudflare AI Gateway and
tiny-ai-gateway, through `http.Client`. No database and no Node library.

```blood
let account = stinger.ai.Account.new(.Anthropic, key)
let model = stinger.ai.Model.new(account, "claude-sonnet-5-6")

let text = stinger.ai.complete(model, "Translate 'hello' to French.")?
```

Everything asks the service `stinger.ai.Models`. A function that uses a model declares
`needs { stinger.ai.Models } fails { stinger.ai.Failure }`, and the app provides it once:

```blood
provide { std.sys.Host, std.tasks.PoolTasks } { provide {
    tls.awslc.Sys, tls.awslc.Live, http.DnsLookup, http.Client.Live, stinger.ai.Models.Live,
} { ... } }
```

`Models.Live` needs `http.Client`, `std.sys.Clock` and `std.sys.Random`, and nothing else, so that a runtime with a
`fetch` of its own can stand in. This package never provides TLS. Use `http.Client.Live` or `http.Client.Reactor`:
`http.ClientFetch` holds an answer back until it is complete. Both refuse plain HTTP and private addresses. Keep it that way
when users can type an address, and use `http.Client.Reactor` with `allow_http` and `allow_private_ips` for an Ollama or a
tiny-ai-gateway of your own.

## Accounts

| Kind | API | Address when `base_url` is empty |
| --- | --- | --- |
| `Anthropic` | Messages | `https://api.anthropic.com` |
| `OpenaiChat` | Chat Completions, for any compatible endpoint | `https://api.openai.com/v1` |
| `OpenaiResponses` | Responses | `https://api.openai.com/v1` |
| `Gemini` | Generative AI | Google's `v1beta` |
| `CloudflareAiGateway` | By model, see `Settings` | `https://gateway.ai.cloudflare.com` |
| `TinyAiGateway` | Messages for Claude, else Chat Completions | none |

An `Account` is a value: build it from settings, or from a row of your own when the owner manages several. Its key is a
`std.Redacted`, which is never shown, and it is taken out of an error that repeats it. OpenAI repeats a few of its characters,
which stay. `gateway_account`
picks the gateway that an app's environment names. An account without a key sends no authentication header.

On Cloudflare only the gateway's own token is sent, so keep the providers' keys there. `anthropic/claude-...` goes to
Anthropic's API, `gpt-...` to Responses, `custom-name/model` to a custom provider and everything else to the gateway's
Chat Completions.

## Asking

`reply` takes a whole conversation:

```blood
let request = stinger.ai.Request {
    system: "Be brief.",
    messages: [.User { parts: [.Text { text: "What is this?" }, stinger.ai.Part.file("application/pdf", bytes)] }],
    effort: .Some(.High),
    cache_key: conversation_id,
}
let reply = stinger.ai.reply(model, request)?
request.messages.push(reply.message())
```

`Message` is plain JSON, so a conversation can be stored and continued later, by another model too. A model gets its own
thoughts back, and no other model does.

`stream` gives out the pieces while they arrive. Return false to stop:

```blood
let reply = stinger.ai.stream(model, request, |event| {
    if event is .Text { delta } { send(delta) }
    true
})?
```

Tools are described by a type, and called by you:

```blood
/// Where to look.
@derive(std.Json, std.JsonSchema)
struct Place { city: str }

let request = stinger.ai.Request { tools: [stinger.ai.Tool.new<Place>("weather", "Looks up the weather")], ..request }
for call in reply.calls() { results.push(call.result(weather(call.args<Place>()?.city))) }
request.messages.push(.Tools { results })
```

`object` answers with a struct. Comments on its fields reach the model:

```blood
let person = stinger.ai.object<Person>(model, stinger.ai.Request.ask("John Doe is a 30-year-old engineer."))?
```

The model is made to answer through a tool where it allows that. An answer that does not fit is sent back once with what
is wrong with it (`repairs`), and then fails with `InvalidOutput`. A prompt that is used in several places is a function.

`embed` needs an OpenAI-style account or a gateway.

## What goes wrong

`Failure.kind` is for the program and `Failure.reason` for the owner: `Billing`, `Authentication`, `UnknownModel`,
`RateLimited` (with `retry_after_ms`), `Overloaded`, `Network`, `TimedOut`, `Cancelled`, `Unreadable`, `TooLong`, `Refused`,
`InvalidOutput` and `Rejected`. Do not show a reason to a stranger.

`RateLimited`, `Overloaded` and `Network` are tried again, three times in all, waiting as long as the provider asks or half a
second, then one. Nothing is repeated once a piece of a stream was given out. `Request.limits` sets the attempts, the time
for the whole call (ten minutes) and the longest silence (three). Cancelling the task ends the call and closes the
connection. An answer may weigh 64 MB, and one event of a stream 1 MB, which is `http.SseParser`'s limit.

`with_fallback` asks models in order, on any accounts:

```blood
let answer = stinger.ai.with_fallback([claude, backup], |model| try stinger.ai.object<Person>(model, request))?
```

The next model is asked when the provider failed or the model cannot read a file. A wrong request, a refusal, a prompt that
is too long or an unusable answer ends it at the first model. Log `answer.failures`: some last until the owner acts
(`kind.needs_owner()`).

## Files

Images go to every model that reads them. PDFs go to Claude, Gemini, and GPT on OpenAI's own API. A file that the model
would not read fails with `Unreadable` before anything is sent. Say what you know better in the model:
`Model { pdfs: .Some(true), ..model }`.

## Facts about models

`model.facts()` says how much a model holds, what it reads and how it thinks. The facts are in `catalog_data.blood`, which
`update-catalog.sh` writes from [models.dev](https://models.dev) with the day it was read. Run it by hand and review the
diff. A model that is not there gets careful guesses, and no thinking unless it is Claude.

`list_models` asks an account for its models, `detect` finds out what answers at an address, `templates` starts a form
for a new account, and `check` asks a model for one word. They need `http.Client` themselves, except `check`.

## Accounts and models that an owner sets up

An app whose owner manages several accounts stores `AccountRow`, `ModelRow` and the model chosen for each role, all in one
`ModelConfig`, which is plain JSON. Keys are stored elsewhere. `ModelCatalog` answers which model does which job:

```blood
let roles = [
    stinger.ai.RoleSpec { name: "assistant", fallback: [.First { need: .Chat }] },
    stinger.ai.RoleSpec { name: "title", fallback: [.Context { name: "bot" }, .Role { role: "assistant" }] },
    stinger.ai.RoleSpec { name: "vision", accepts: [.Vision], fallback: [.First { need: .Vision }] },
]
let catalog = stinger.ai.ModelCatalog.new(config, roles)
if catalog.for_role("title", [("bot", bot_model)]) is .Some(found) {
    let model = catalog.model(found.model.id, |account| key_of(account))
}
```

A model chosen for a role wins when it can be used. Otherwise its fallbacks are tried in order: the `First` model that is
good enough, one the caller names (`Context`), the `Setting` of another role, or whatever another `Role` comes to. An account
with `via` goes through a Cloudflare AI Gateway account and uses its key.

An app adds a kind of its own as a `KindSpec`, with an address and limits, and passes it to `ModelCatalog.new`.

A prompt with a type going in and another coming out is a function that calls `object`:

```blood
fn extract_person(model: stinger.ai.Model, about: str) -> Person needs { stinger.ai.Models } fails { stinger.ai.Failure } {
    stinger.ai.object<Person>(model, stinger.ai.Request { system: "Extract the person.", ..stinger.ai.Request.ask(about) })?
}
```

## Classifiers

`classify` puts questions to a classifier on Workers AI (`CLASSIFIERS`) and gets probabilities back. It needs a
`CloudflareAiGateway` account whose token may also run Workers AI:

```blood
let verdict = stinger.ai.classify(model, stinger.ai.Case {
    state: message, questions: [("spam", .YesNo { instructions: "Is it spam?", yes: "It sells.", no: "It does not." })],
})?
```

## A gateway on the tailnet

`gateway_account_or_tailnet(env)` looks for a tiny-ai-gateway on the machine's own tailnet when the environment names no
gateway, and uses one that wants no key. It asks the Tailscale CLI, and trusts only names of this tailnet at Tailscale
addresses. It needs `std.sys.Process`, `http.HostLookup` and an `http.Client` that allows plain HTTP and private addresses.
Use such a client only when no user can type an address. Between that check and a request the name is looked up again.

## Tests of an app

`Models.Scripted` answers without HTTP and remembers what it was asked:

```blood
provide { stinger.ai.Models.Scripted([stinger.ai.Answered.object(Person { name: "Jo", age: 28 }), .Text { text: "Hi" }]) } {
    ...
    assert stinger.ai.Script.sent()[0].request.system.contains("Jo")
}
```

## Not verified against real providers

There were no keys. With a made-up one, all four APIs answered over TLS on 2027-01-01 that access is refused, and
OpenRouter's list of models was read. The streams in the tests follow the providers' documentation and the behavior of pi-ai. Check with a
real key:

- each kind: one answer, one stream, one tool call with a second turn, one image and one PDF;
- thinking: Claude with a budget (Haiku 4.5) and with a level, GPT on Responses with its reasoning sent back, Gemini 3 and
  later with the signature of a call, and Gemini after a turn of another model, whose calls have no signature;
- `cache_read` above 0 on the second request;
- `object` with a type that has optional fields and enums, on each API: providers take different parts of JSON Schema;
- Cloudflare's three routes, and tiny-ai-gateway with and without a key;
- an unknown model and an empty account on each;
- a classifier of each family, and a gateway found on a real tailnet.

## Credits

The behavior and much of the knowledge about providers is adapted from two MIT licensed projects, under the terms in this
repository's `LICENSE`:

- [Groot](https://github.com/AshikNesin/groot), Copyright (c) Ashik Nesin
- [pi-ai](https://github.com/earendil-works/pi), Copyright (c) 2026 Earendil Inc.

The facts about models come from [models.dev](https://github.com/anomalyco/models.dev), also MIT licensed.
