#!/bin/sh
# Writes catalog_data.blood from models.dev, for somebody to review as a diff. Run it by hand: it
# needs curl and jq, and neither the build nor the tests call it.
#   packages/ai/update-catalog.sh [api.json]      reads a saved copy instead of the network
set -eu

source=https://models.dev/api.json
folder=$(cd "$(dirname "$0")" && pwd)
input=${1:-}
if [ -z "$input" ]; then
  input=$(mktemp)
  trap 'rm -f "$input"' EXIT
  curl -fsSL --proto '=https' --retry 3 -o "$input" "$source"
fi

day=$(date -u -r "$input" +%Y-%m-%d)
{
  cat <<HEAD
/// Written by update-catalog.sh. Do not edit: run the script and review the diff.
/// Source: $source (models.dev, MIT), read on $day.
namespace stinger.ai

/// The day the catalog was read from $source.
pub const CATALOG_DATE: str = "$day"

/// A model a line: id, provider, name, context window, most output tokens, flags and efforts, with
/// tabs between. A provider nearer the top wins for an id that several have. The flags: i images,
/// p PDFs, r reasoning, o reasoning can be turned off, b reasoning takes a token budget,
/// t temperature.
priv const CATALOG: str = r#"
HEAD
  jq -er '
    def line($provider; $id): [
      $id, $provider, .name, (.limit.context | tostring), (.limit.output | tostring),
      ([ (if .modalities.input | index("image") then "i" else empty end),
         (if .modalities.input | index("pdf") then "p" else empty end),
         (if .reasoning then "r" else empty end),
         (if [.reasoning_options[]? | select(.type == "toggle" or (.values // [] | index("none")))] | length > 0 then "o" else empty end),
         (if [.reasoning_options[]? | select(.type == "budget_tokens")] | length > 0 then "b" else empty end),
         (if .temperature then "t" else empty end) ] | join("")),
      ([.reasoning_options[]? | .values // [] | .[] | strings | select(IN("minimal", "low", "medium", "high", "xhigh", "max"))] | join(","))
    ] | map(gsub("[\\t\\n\"]"; " ")) | join("\t");
    def chat: (.modalities.output | index("text")) and .limit.context > 0 and .limit.output > 0;
    def chats($provider): .[$provider].models | to_entries | sort_by(.key)[].value | select(chat);
    (("anthropic", "openai", "google", "deepseek", "xai", "mistral", "zai", "moonshotai", "minimax", "alibaba", "xiaomi", "groq") as $p
      | chats($p) | line($p; .id)),
    # Cloudflare passes these on to the provider under its own name for the model, and Anthropic
    # writes versions with dashes.
    (chats("cloudflare-ai-gateway")
      | (if .id | startswith("anthropic/") then .id | ltrimstr("anthropic/") | gsub("\\."; "-")
         elif .id | startswith("openai/") then .id | ltrimstr("openai/")
         else empty end) as $id
      | line("cloudflare-ai-gateway"; $id)),
    (chats("cloudflare-workers-ai") | line("cloudflare-ai-gateway"; "workers-ai/" + .id))
  ' "$input"
  echo '"#'
} > "$folder/catalog_data.blood.new"
mv "$folder/catalog_data.blood.new" "$folder/catalog_data.blood"
