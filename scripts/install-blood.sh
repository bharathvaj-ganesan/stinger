#!/bin/sh
# Installs the Blood release this repository is pinned to into the folder given, as the gate does on Linux.
# The checksums are kept here, so a replaced release is refused.
set -eu

version=0.0.29
case "$(uname -sm)" in
  "Linux x86_64") host=linux-x86_64 sum=9b79537d6096747979ea1d63d92a14aacd4a041ab8e1b4c6e8e74329ab421083 ;;
  "Linux aarch64") host=linux-arm64 sum=7d89c373b932ae318c022644e7101fa9a2cd792ff293e76012c19abcc5b51025 ;;
  "Darwin arm64") host=macos-arm64 sum=f9d08c66232ecf20ac9b57653e9556fd1f21e956e72cae2ba7cf829e303e7e86 ;;
  *) echo "There is no Blood $version for $(uname -sm)." >&2; exit 1 ;;
esac

target=${1:?usage: install-blood.sh FOLDER}
mkdir -p "$target"
archive="$target/blood.tar.gz"
curl -fsSL --proto '=https' --retry 3 -o "$archive" \
  "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$host.tar.gz"
if command -v sha256sum >/dev/null; then check="sha256sum -c -"; else check="shasum -a 256 -c -"; fi
echo "$sum  $archive" | $check
tar -xzf "$archive" -C "$target"
rm "$archive"
"$target/blood" --version
